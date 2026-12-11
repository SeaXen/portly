"""Categories and rules engine for Portly with ReDoS safeguards."""

import re
from typing import Any, Dict, List, Optional, Tuple

_regex_cache: Dict[str, Optional[re.Pattern]] = {}


def _safe_regex_match(pattern: str, target: str) -> bool:
    """Safely tests regex with length bounds and catastrophic backtracking prevention."""
    if not pattern or len(pattern) > 100:
        return False

    # Block obvious nested quantifiers that cause ReDoS (e.g. (a+)+ or (x*)*)
    if re.search(r'\([^)]*[\+\*]\)[\+\*]', pattern):
        return False
    # Overlapping alternation under a quantifier ((a|aa)+) is exponential too.
    if re.search(r'\([^)]*\|[^)]*\)[\+\*]', pattern):
        return False

    if pattern not in _regex_cache:
        try:
            _regex_cache[pattern] = re.compile(pattern, re.IGNORECASE)
        except Exception:
            _regex_cache[pattern] = None

    compiled = _regex_cache.get(pattern)
    if compiled is None:
        return False

    try:
        # Bound the target: cmdlines are attacker-controlled and long inputs
        # amplify any residual backtracking in user-supplied patterns.
        return bool(compiled.search(target[:4096]))
    except Exception:
        return False


def _match_text_op(op: str, rule_val_raw: str, rule_val: str, target_raw: str) -> bool:
    target = target_raw.lower()
    if op == "contains":
        return rule_val in target
    if op == "equals":
        return rule_val == target
    if op == "startswith":
        return target.startswith(rule_val)
    if op == "regex":
        return _safe_regex_match(rule_val_raw, target_raw)
    return False


def match_rule(app: Dict[str, Any], rule: Dict[str, Any]) -> bool:
    """Checks if an app matches a single rule."""
    field = str(rule.get("field") or "").lower()
    op = str(rule.get("operator") or "contains").lower()
    raw_val = rule.get("value")
    if raw_val is None:
        return False
    rule_val_raw = str(raw_val).strip()
    if not rule_val_raw or not field:
        return False
    rule_val = rule_val_raw.lower()

    target_raw = ""
    if field == "image":
        target_raw = str(app.get("image") or "")
    elif field == "process":
        target_raw = str(app.get("process_name") or app.get("name") or "")
    elif field == "cmdline":
        target_raw = str(app.get("cmdline") or "")
    elif field == "compose_project":
        target_raw = str(app.get("compose_project") or "")
    elif field == "port":
        port = app.get("port")
        if port is None:
            return False
        if op == "range":
            if "-" in rule_val:
                try:
                    start_str, end_str = rule_val.split("-", 1)
                    start_port = int(start_str.strip())
                    end_port = int(end_str.strip())
                    return start_port <= int(port) <= end_port
                except ValueError:
                    return False
            return False
        elif op == "equals":
            try:
                return int(port) == int(rule_val)
            except ValueError:
                return False
        elif op == "contains":
            return rule_val in str(port)
        return False
    elif field == "label":
        labels = app.get("labels") or {}
        if not isinstance(labels, dict):
            return False
        for k, v in labels.items():
            k_str = str(k)
            v_str = str(v)
            candidates = (k_str, v_str, f"{k_str}={v_str}") if "=" in rule_val_raw else (k_str, v_str)
            if any(_match_text_op(op, rule_val_raw, rule_val, cand) for cand in candidates):
                return True
        return False
    else:
        target_raw = str(app.get(field) or "")

    return _match_text_op(op, rule_val_raw, rule_val, target_raw)


_BUILTIN_CATEGORY_KEYWORDS: Tuple[Tuple[str, Tuple[str, ...]], ...] = (
    ("databases", (
        "postgres", "redis", "valkey", "mysql", "mariadb", "mongo", "sqlite",
        "clickhouse", "qdrant", "meilisearch", "typesense", "minio", "influx",
    )),
    ("monitoring", (
        "grafana", "prometheus", "uptime-kuma", "beszel", "netdata", "dozzle",
        "loki", "jaeger", "sentry", "glances", "scrutiny",
    )),
    ("development", (
        "forgejo", "gitea", "gitlab", "github", "jenkins", "woodpecker",
        "opencode", "code-server", "vscode", "vite", "webpack", "next",
        "jupyter", "storybook", "hermes", "swagger", "registry",
    )),
    ("infrastructure", (
        "nginx", "traefik", "caddy", "haproxy", "cloudflared", "tailscaled",
        "wireguard", "sshd", "smbd", "samba", "casaos", "portainer",
        "dockhand", "dockpeek", "arcane", "diun", "docker-socket-proxy",
        "dnsmasq", "pihole", "adguard", "coredns", "authentik", "authelia",
        "keycloak", "miniserv",
    )),
    ("automation", (
        "n8n", "homeassistant", "hass", "node-red", "qbittorrent",
        "transmission", "deluge", "sonarr", "radarr", "prowlarr", "bazarr",
        "jellyfin", "plex", "emby", "immich", "paperless", "filebrowser",
        "searxng", "vaultwarden", "nextcloud", "syncthing",
    )),
)


def categorize_app(app: Dict[str, Any], rules: List[Dict[str, Any]]) -> str:
    """Matches app against ordered rules and returns category_id or 'uncategorized'."""
    # Check docker label override first
    if app.get("label_category"):
        return app["label_category"]

    for rule in sorted(rules, key=lambda r: r.get("priority", 10)):
        if match_rule(app, rule):
            return rule.get("category_id", "uncategorized")

    haystack = " ".join(
        str(app.get(k) or "")
        for k in ("name", "process_name", "container_name", "image", "compose_project", "cmdline")
    ).lower()
    if haystack.strip():
        for cat_id, keywords in _BUILTIN_CATEGORY_KEYWORDS:
            if any(kw in haystack for kw in keywords):
                return cat_id

    return "uncategorized"


def preview_rule_matches(rule: Dict[str, Any], apps: List[Dict[str, Any]]) -> List[str]:
    """Returns list of app IDs matching the rule for live preview."""
    matched_ids = []
    for app in apps:
        if match_rule(app, rule):
            matched_ids.append(app.get("id", ""))
    return matched_ids
