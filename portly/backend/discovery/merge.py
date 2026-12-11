"""Merges and unifies host processes, Docker containers, and custom apps."""

import threading
import time
from typing import Any, Dict, List, Optional, Set, Tuple

from portly.backend.categories import categorize_app
from portly.backend.identity import annotate_identity
from portly.backend.system_ports import is_system_port, parse_extra_system_ports
from portly.backend.webprobe import get_shared_web_probe, probe_target_for_app
from portly.backend.discovery.docker_src import discover_docker_containers, is_docker_available
from portly.backend.discovery.host import discover_host_ports
from portly.backend.health import format_host_for_url
from portly.backend.store import Store


_LOCAL_HOSTS = ("localhost", "127.0.0.1", "::1", "0.0.0.0", "::", "")
_tls_cache: Dict[str, Dict[str, Any]] = {}
_tls_cache_lock = threading.Lock()


def update_tls_cache(app_id: str, tls_info: Optional[Dict[str, Any]]) -> None:
    """Cache real inspected TLS certificate status for app_id, or clear stale data when invalid."""
    if not app_id:
        return
    with _tls_cache_lock:
        if (
            isinstance(tls_info, dict)
            and tls_info.get("is_tls")
            and not tls_info.get("error")
            and tls_info.get("days_remaining") is not None
        ):
            _tls_cache[app_id] = {
                "tls_days_remaining": int(tls_info["days_remaining"]),
                "tls_expired": bool(tls_info.get("expired", False)),
            }
        else:
            _tls_cache.pop(app_id, None)


def get_cached_tls(app_id: str) -> Optional[Dict[str, Any]]:
    """Return cached TLS status dict for app_id without performing network I/O."""
    with _tls_cache_lock:
        entry = _tls_cache.get(app_id)
        return dict(entry) if entry else None


def clear_tls_cache() -> None:
    """Clear the in-memory TLS status cache."""
    with _tls_cache_lock:
        _tls_cache.clear()


def _is_local_host(host: Optional[str]) -> bool:
    """Return True when host refers to a local loopback or wildcard interface."""
    if host is None:
        return True
    norm = str(host).strip().lower().strip("[]")
    return norm in _LOCAL_HOSTS


def merge_discovered_apps(store: Store, public_host: str = "") -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    Discovers all sources, merges them according to merge rules,
    resolves conflicts, applies overrides and categorization.
    Returns (apps_list, conflicts_list).
    """
    host_apps = discover_host_ports()
    docker_apps = discover_docker_containers()
    custom_apps_raw = store.get_custom_apps()
    app_overrides = store.get_all_app_overrides()
    rules = store.get_rules()

    # 1. Filter host apps: suppress docker-proxy and container relay wrapper processes
    # (e.g. wslrelay, com.docker.backend, vpnkit, rootlesskit) and reconcile host listeners
    # owned by discovered Docker containers (bridge internal PIDs or network_mode: host).
    docker_by_cid: Dict[str, List[Dict[str, Any]]] = {}
    docker_by_pid: Dict[int, List[Dict[str, Any]]] = {}
    for d in docker_apps:
        cid = d.get("container_id") or ""
        if cid:
            docker_by_cid.setdefault(cid, []).append(d)
        cpid = d.get("container_pid") or 0
        if cpid > 0:
            docker_by_pid.setdefault(cpid, []).append(d)

    promoted_cids: Set[str] = set()
    promoted_docker_entries: List[Dict[str, Any]] = []
    filtered_host: List[Dict[str, Any]] = []
    for h in host_apps:
        p_name = h.get("process_name", "").lower()
        if any(r in p_name for r in ("docker-proxy", "wslrelay", "com.docker.backend", "vpnkit", "rootlesskit")):
            continue

        h_cid = h.get("container_id") or ""
        h_pid = h.get("pid") or 0
        matched_docker = (
            docker_by_cid.get(h_cid)
            or (docker_by_pid.get(h_pid) if h_pid > 0 else None)
        )
        if matched_docker:
            placeholder = next((d for d in matched_docker if d.get("port", 0) == 0), None)
            if placeholder is not None and h.get("port", 0) > 0:
                c_name = placeholder.get("container_name") or placeholder.get("name") or "container"
                h_port = h["port"]
                h_proto = (h.get("proto") or "tcp").lower()
                promoted = {
                    **placeholder,
                    "id": f"docker:{c_name}:{h_port}/{h_proto}",
                    "port": h_port,
                    "container_port": h_port,
                    "proto": h_proto,
                    "bind": h.get("bind") or "0.0.0.0",
                    "pid": h_pid,
                    "worker_pids": h.get("worker_pids", []),
                    "status": h.get("status") or placeholder.get("status", "up"),
                }
                if not promoted.get("cpu_percent") and h.get("cpu_percent") is not None:
                    promoted["cpu_percent"] = h["cpu_percent"]
                if not promoted.get("ram_mb") and h.get("ram_mb") is not None:
                    promoted["ram_mb"] = h["ram_mb"]
                if placeholder.get("container_id"):
                    promoted_cids.add(placeholder["container_id"])
                promoted_docker_entries.append(promoted)
            continue

        filtered_host.append(h)

    if promoted_cids:
        docker_apps = [
            d for d in docker_apps
            if not (d.get("port", 0) == 0 and d.get("container_id") in promoted_cids)
        ] + promoted_docker_entries

    # 2. Add custom apps
    latest_health_map = (
        store.get_all_latest_health()
        if store and hasattr(store, "get_all_latest_health")
        else None
    )
    custom_apps: List[Dict[str, Any]] = []
    for ca in custom_apps_raw:
        app_id = ca["id"]
        # Format stable id if not already custom:
        if not app_id.startswith("custom:"):
            app_id = f"custom:{app_id}"

        # Resolve live status from background health poller if recorded;
        # with no snapshot the state is genuinely unknown, not healthy.
        custom_status = "unknown"
        latency_ms = 0.0
        latest = None
        if latest_health_map is not None:
            latest = latest_health_map.get(app_id)
        elif store and hasattr(store, "get_latest_health"):
            latest = store.get_latest_health(app_id)
        if latest:
            custom_status = "up" if latest.get("ok") else "down"
            latency_ms = float(latest.get("latency_ms", 0.0))

        raw_host = ca.get("host")
        host_val = raw_host.strip() if isinstance(raw_host, str) else ""
        is_local = _is_local_host(host_val)
        host_display = host_val or "localhost"
        if is_local:
            host_norm = host_val.lower().strip("[]")
            bind_val = "0.0.0.0" if host_norm in ("0.0.0.0", "::") else "127.0.0.1"
        else:
            bind_val = host_display

        custom_apps.append({
            "id": app_id,
            "source": "custom",
            "name": ca["name"],
            "process_name": ca["name"],
            "port": ca["port"],
            "host": host_display,
            "proto": (ca.get("proto") or "tcp").lower(),
            "bind": bind_val,
            "status": custom_status,
            "latency_ms": latency_ms,
            "health_path": ca.get("health_path", "/health"),
            "health_interval": ca.get("health_interval", 30),
            "start_cmd": ca.get("start_cmd"),
            "stop_cmd": ca.get("stop_cmd"),
            "workdir": ca.get("workdir"),
            "log_file": ca.get("log_file"),
            "start_on_boot": ca.get("start_on_boot", False),
            "env": ca.get("env", {}),
            "update_cmd": ca.get("update_cmd"),
            "expected_status": ca.get("expected_status", "200,204,301,302"),
            "custom_headers": ca.get("custom_headers", {}),
            "cpu_percent": None,
            "ram_mb": None,
            "uptime_sec": None,
            "created_at": ca.get("created_at", time.time()),
        })

    # Reconcile local custom apps with matching host listeners on (port, proto)
    # so they inherit live PID/CPU/RAM/uptime/status without creating false conflicts.
    reconciled_host_indices: Set[int] = set()
    for ca_item in custom_apps:
        if not _is_local_host(ca_item.get("host")):
            continue
        ca_port = ca_item.get("port", 0)
        if ca_port <= 0:
            continue
        ca_proto = (ca_item.get("proto") or "tcp").lower()
        ca_bind = ca_item.get("bind", "127.0.0.1")

        matched_idx: Optional[int] = None
        for idx, h in enumerate(filtered_host):
            if idx in reconciled_host_indices:
                continue
            if h.get("port") != ca_port:
                continue
            if (h.get("proto") or "tcp").lower() != ca_proto:
                continue
            h_bind = h.get("bind")
            if not _is_local_host(h_bind):
                continue
            if h_bind == ca_bind:
                matched_idx = idx
                break
            if matched_idx is None:
                matched_idx = idx

        if matched_idx is not None:
            reconciled_host_indices.add(matched_idx)
            h = filtered_host[matched_idx]
            if h.get("pid") is not None:
                ca_item["pid"] = h["pid"]
            if h.get("worker_pids") is not None:
                ca_item["worker_pids"] = h["worker_pids"]
            for metric in ("cpu_percent", "ram_mb", "uptime_sec", "stats_age_sec"):
                if metric in h:
                    ca_item[metric] = h[metric]
            if h.get("bind"):
                ca_item["bind"] = h["bind"]
            ca_item["status"] = h.get("status") or "up"

    remaining_host = [
        h for idx, h in enumerate(filtered_host) if idx not in reconciled_host_indices
    ]

    # Combine all raw discovered apps
    all_raw = docker_apps + remaining_host + custom_apps

    # 3. Conflict Detection:
    # If two different apps claim the same host port on the same protocol with overlapping binds, mark conflict
    port_proto_to_apps: Dict[Tuple[int, str], List[Dict[str, Any]]] = {}
    for app in all_raw:
        if app.get("source") == "custom" and not _is_local_host(app.get("host")):
            continue
        port = app.get("port", 0)
        if port <= 0:
            continue
        proto = app.get("proto", "tcp").lower()
        port_proto_to_apps.setdefault((port, proto), []).append(app)

    conflicts: List[Dict[str, Any]] = []
    conflicted_ids: Set[str] = set()

    for (port, proto), app_list in port_proto_to_apps.items():
        if len(app_list) > 1:
            unique_sources = set(a["id"] for a in app_list)
            def _owner_key(a: Dict[str, Any]) -> Tuple[str, Any]:
                if a.get("container_id"):
                    return ("cid", a["container_id"])
                if (a.get("pid") or 0) > 0:
                    return ("pid", a["pid"])
                return ("id", a["id"])
            unique_owners = set(_owner_key(a) for a in app_list)
            if len(unique_sources) > 1 and len(unique_owners) > 1:
                binds = [a.get("bind", "0.0.0.0") for a in app_list]
                has_wildcard = any(b in ("0.0.0.0", "::") for b in binds)
                has_duplicate_bind = len(binds) != len(set(binds))
                if has_wildcard or has_duplicate_bind:
                    conflicts.append({
                        "port": port,
                        "proto": proto,
                        "apps": [a["name"] for a in app_list],
                        "ids": list(unique_sources)
                    })
                    for a in app_list:
                        conflicted_ids.add(a["id"])

    # 4. Finalize Unified Apps List with Stored Overrides
    final_apps: List[Dict[str, Any]] = []
    seen_ids: Set[str] = set()

    for item in all_raw:
        app_id = item["id"]
        if app_id in seen_ids:
            continue
        seen_ids.add(app_id)

        # Merge stored overrides
        override = app_overrides.get(app_id, {})

        name = override.get("name") or item.get("name") or "App"
        icon = override.get("icon") or item.get("label_icon") or ""
        tags = override.get("tags") or []
        notes = override.get("notes") or ""

        # Check explicit overrides vs label fallback
        if override.get("pinned") is not None:
            pinned = bool(override["pinned"])
        else:
            pinned = False

        if override.get("hidden") is not None:
            hidden = bool(override["hidden"])
        else:
            hidden = bool(item.get("hidden_by_label", False))

        sort_order = override.get("sort_order", 0)
        url_override = override.get("url_override") or item.get("label_url") or ""

        # Category resolution
        manual_category = override.get("category_id")
        if manual_category:
            category_id = manual_category
            category_mode = "manual"
        else:
            category_id = item.get("label_category") or categorize_app(item, rules)
            category_mode = "manual" if item.get("label_category") else "auto"

        # Status
        status = item.get("status", "unknown")
        if app_id in conflicted_ids:
            status = "conflict"

        # URL Construction
        port = item.get("port", 0)
        bind = item.get("bind", "127.0.0.1")
        item_host = (item.get("host") or "").strip()
        item_host_bare = item_host.strip("[]").lower()
        bind_bare = (bind or "").strip().strip("[]").lower()
        has_custom_url = bool(url_override)
        has_tls = bool(item.get("has_tls") or port in (443, 8443))
        scheme = "https" if has_tls else "http"

        if url_override:
            open_url = url_override
        elif port <= 0:
            open_url = ""
        elif item_host and not _is_local_host(item_host):
            open_url = f"{scheme}://{format_host_for_url(item_host)}:{port}"
        elif public_host:
            open_url = f"{scheme}://{format_host_for_url(public_host)}:{port}"
        elif item_host_bare == "::1" or bind_bare == "::1":
            open_url = f"{scheme}://[::1]:{port}"
        elif bind_bare in ("127.0.0.1", "0.0.0.0", "::", "", "none"):
            open_url = f"{scheme}://localhost:{port}"
        else:
            open_url = f"{scheme}://{format_host_for_url(bind)}:{port}"

        # Local only badge if bound strictly to 127.0.0.1
        local_only = (bind == "127.0.0.1")

        cached_tls = get_cached_tls(app_id) if has_tls else None
        tls_days = item.get("tls_days_remaining")
        if tls_days is None and cached_tls:
            tls_days = cached_tls.get("tls_days_remaining")
        tls_exp = item.get("tls_expired")
        if tls_exp is None and cached_tls:
            tls_exp = cached_tls.get("tls_expired")

        final_app = {
            **item,
            "id": app_id,
            "name": name,
            "has_name_override": bool(override.get("name")),
            "icon": icon,
            "category_id": category_id,
            "category_mode": category_mode,
            "tags": tags,
            "notes": notes,
            "pinned": pinned,
            "hidden": hidden,
            "sort_order": sort_order,
            "status": status,
            "open_url": open_url,
            "url_override": url_override,
            "has_custom_url": has_custom_url,
            "local_only": local_only,
            "has_tls": has_tls,
        }
        if tls_days is not None:
            final_app["tls_days_remaining"] = tls_days
        if tls_exp is not None:
            final_app["tls_expired"] = tls_exp
        final_apps.append(final_app)

    annotate_identity(final_apps)
    wp = get_shared_web_probe()
    extra_sys = parse_extra_system_ports(
        store.get_setting("system_ports_extra", "") if store and hasattr(store, "get_setting") else ""
    )
    for app in final_apps:
        app.pop("has_name_override", None)
        if (app.get("port") or 0) <= 0 or (app.get("proto") or "tcp").lower() != "tcp":
            app["is_web"] = False
        elif app.get("has_custom_url") or (app.get("source") == "custom" and app.get("health_path")):
            app["is_web"] = True
        else:
            target = probe_target_for_app(app)
            app["is_web"] = wp.cached(*target) if target else None
        app["is_system_port"] = is_system_port(app, extra=extra_sys)
    return final_apps, conflicts
