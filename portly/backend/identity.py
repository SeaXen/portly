"""Friendly display names and stable app grouping ids (Task 2.1)."""

from __future__ import annotations

import os
import re
import shlex
from typing import Any, Dict, List

_ACRONYMS = frozenset({
    "DNS", "SSH", "SMB", "UI", "API", "DB", "TLS", "SSL",
    "HTTP", "HTTPS", "VPN", "TCP", "UDP", "FTP", "SFTP", "NAS", "SQL",
})

_GENERIC_COMPOSE_SERVICES = frozenset({"app", "web", "server", "service", "main"})
_GENERIC_SCRIPTS = frozenset({"server.py", "main.py", "app.py", "run.py", "cli.py", "__main__.py", "index.js", "server.js"})
_INTERPRETERS = frozenset({"python", "python3", "node", "nodejs", "bun", "deno", "ruby", "java", "perl"})


def _titleize(raw: str) -> str:
    cleaned = re.sub(r"-\d+$", "", raw.strip())
    parts = [p for p in re.split(r"[-_/\s]+", cleaned) if p]
    if not parts:
        return raw.strip() or "App"
    out = []
    for p in parts:
        up = p.upper()
        if up in _ACRONYMS:
            out.append(up)
        else:
            out.append(p[0].upper() + p[1:])
    return " ".join(out)


def _image_basename(image: str) -> str:
    s = (image or "").strip()
    if not s or s.startswith("sha256:"):
        return ""
    # Strip tag/digest then take repo basename
    s = s.split("@", 1)[0]
    last_slash = s.rfind("/")
    tail = s[last_slash + 1 :] if last_slash != -1 else s
    repo = tail.split(":", 1)[0]
    if repo in ("unknown", ""):
        return ""
    return _titleize(repo)


def _name_from_cmdline(cmdline: str) -> str:
    if not cmdline:
        return ""
    try:
        tokens = shlex.split(cmdline)
    except ValueError:
        tokens = cmdline.split()
    if not tokens:
        return ""
    # Do not extract inline code when invoked with -c / -e
    if "-c" in tokens or "-e" in tokens:
        return ""
    for i, tok in enumerate(tokens):
        if tok == "-m" and i + 1 < len(tokens):
            mod = tokens[i + 1].strip()
            if mod:
                return mod if "." in mod else _titleize(mod)
    for tok in tokens[1:]:
        if tok.startswith("-"):
            continue
        base = os.path.basename(tok)
        if base.endswith((".py", ".js", ".ts", ".mjs", ".cjs", ".rb", ".jar")):
            if base.lower() in _GENERIC_SCRIPTS:
                parent = os.path.basename(os.path.dirname(tok))
                if parent and parent not in (".", "/", "src", "app"):
                    return _titleize(parent)
            stem = os.path.splitext(base)[0]
            if stem:
                return _titleize(stem)
    return ""


def friendly_name(app: Dict[str, Any]) -> str:
    """Resolve a human-readable launcher title without mutating id/name."""
    if app.get("has_name_override") and app.get("name"):
        return str(app["name"]).strip()

    labels = app.get("labels") if isinstance(app.get("labels"), dict) else {}
    portly_label = (labels.get("portly.name") or "").strip()
    if portly_label:
        return portly_label

    compose_svc = (labels.get("com.docker.compose.service") or app.get("compose_service") or "").strip()
    if compose_svc and compose_svc.lower() not in _GENERIC_COMPOSE_SERVICES:
        return _titleize(compose_svc)

    image_title = _image_basename(str(app.get("image") or ""))
    if image_title:
        return image_title

    cname = str(app.get("container_name") or "").strip()
    if cname:
        return _titleize(cname)

    proc = str(app.get("process_name") or app.get("name") or "").strip()
    proc_base = proc.lower().rstrip("0123456789.")
    if proc.lower() in _INTERPRETERS or proc_base in ("python", "node"):
        from_cmd = _name_from_cmdline(str(app.get("cmdline") or ""))
        if from_cmd:
            return from_cmd

    raw_name = str(app.get("name") or proc or "App").strip()
    return _titleize(raw_name)


def group_id_for(app: Dict[str, Any]) -> str:
    """Compute a stable grouping identifier so multiple ports of one app share one tile."""
    source = (app.get("source") or "").lower()
    if source == "docker":
        labels = app.get("labels") if isinstance(app.get("labels"), dict) else {}
        proj = (app.get("compose_project") or labels.get("com.docker.compose.project") or "").strip()
        svc = (app.get("compose_service") or labels.get("com.docker.compose.service") or "").strip()
        if proj and svc:
            return f"docker:{proj}/{svc}"
        cid = (app.get("container_id") or "").strip()
        cname = (app.get("container_name") or app.get("name") or "").strip()
        return f"docker:{cid or cname}"
    if source == "host":
        proc = (app.get("process_name") or app.get("name") or "proc").strip()
        pid = app.get("pid") or 0
        if pid > 0:
            return f"host:{proc}:{pid}"
        return str(app.get("id") or f"host:{proc}")
    return str(app.get("id") or "")


def annotate_identity(apps: List[Dict[str, Any]]) -> None:
    """Populate display_name and group_id on every app dict in place."""
    for app in apps:
        app["display_name"] = friendly_name(app)
        app["group_id"] = group_id_for(app)
