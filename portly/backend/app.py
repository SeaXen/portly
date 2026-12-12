"""Portly FastAPI application: REST API, SSE streaming, static files, and background monitoring."""

import asyncio
import csv
import gc
import hmac
import io
import ipaddress
import json
import logging
import os
import re
import threading
import time
import uuid
from typing import Any, Dict, List, Optional, Set, Tuple
from urllib.parse import urlparse

from fastapi import Cookie, Depends, FastAPI, HTTPException, Header, Query, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sse_starlette.sse import EventSourceResponse
from starlette.middleware.gzip import GZipMiddleware

from portly import __version__
from portly.backend import auth, favicon as favicon_module, proxy_gen, tls_inspector
from portly.backend.actions import docker_actions, process_actions
from portly.backend.discovery.docker_src import (
    enable_docker_background_workers,
    get_docker_client,
    is_docker_available,
    set_active_clients,
    set_activity_probe,
    set_on_docker_event,
    shutdown_docker_background_workers,
)
from portly.backend.discovery.host import discover_host_ports
from portly.backend.discovery.merge import merge_discovered_apps, update_tls_cache
from portly.backend.health import _is_safe_health_host, check_app_health, unbracket_host
from portly.backend.notifications import detect_changes, send_email_sync, send_webhook_sync
from portly.backend.ports import check_port_availability, check_preflight_collisions, plan_port_change, suggest_free_ports
from portly.backend.stats import collect_snapshot, get_current_stats, get_detailed_system_stats
from portly.backend.store import Store, DEFAULT_DATA_DIR
from portly.backend.webprobe import get_shared_web_probe, probe_target_for_app

logger = logging.getLogger("portly.app")
_main_event_loop: Optional[asyncio.AbstractEventLoop] = None

from contextlib import asynccontextmanager

store = Store()

# Cached discovery state
_cached_apps: List[Dict[str, Any]] = []
_cached_conflicts: List[Dict[str, Any]] = []
_last_scan_time: float = 0.0
_sse_subscribers: List[asyncio.Queue] = []
_last_sse_snapshot_key: Optional[str] = None
_last_sse_structural_key: Optional[str] = None
_last_sse_stats_key: Optional[str] = None
_last_sse_app_metrics_key: Optional[str] = None
_scan_lock = asyncio.Lock()
_refresh_seq = 0
_refresh_done_seq = 0
_safe_mode_unlocked_at: Optional[float] = None
_setup_lock = threading.Lock()

# Cache for the `public_host` setting: read on every request otherwise.
_public_host_cache: Optional[str] = None


def _get_public_host() -> str:
    global _public_host_cache
    if _public_host_cache is None:
        _public_host_cache = store.get_setting("public_host", "").strip()
    return _public_host_cache


def _invalidate_public_host_cache():
    global _public_host_cache
    _public_host_cache = None


_last_client_activity: Optional[float] = None


def _mark_client_activity():
    global _last_client_activity
    _last_client_activity = time.monotonic()


def _is_dashboard_active() -> bool:
    return bool(_sse_subscribers) or (
        _last_client_activity is not None and (time.monotonic() - _last_client_activity) < 30.0
    )


def poller_sleep_seconds(interval: float, dashboard_active: bool, wants_events: bool) -> float:
    """Compute background discovery sleep interval based on dashboard activity and alerting settings."""
    if dashboard_active:
        return max(1.0, float(interval))
    if wants_events:
        return max(12.0, float(interval))
    return max(30.0, float(interval))


_SSE_VOLATILE_FIELDS = (
    "uptime_sec",
    "stats_age_sec",
    "cpu_percent",
    "ram_mb",
    "ram_limit_mb",
    "net_rx_mb",
    "net_tx_mb",
    "block_read_mb",
    "block_write_mb",
    "latency_ms",
    "health_latency_ms",
    "health_checked_at",
)


def _sse_snapshot_fingerprint(
    safe_apps: List[Dict[str, Any]],
    conflicts: List[Dict[str, Any]],
    docker_avail: bool = True,
    docker_err: str = "",
) -> str:
    """Build a stable digest of app/conflict + telemetry state, bucketing stats_age_sec to staleness."""
    normalized_apps = []
    for a in safe_apps:
        age = a.get("stats_age_sec")
        entry = dict(a)
        entry.pop("uptime_sec", None)
        entry["stats_age_sec"] = (age is None or age > 15)
        normalized_apps.append(entry)
    return json.dumps(
        {
            "apps": normalized_apps,
            "conflicts": conflicts,
            "docker_available": docker_avail,
            "docker_message": docker_err,
        },
        sort_keys=True,
        default=str,
    )


def _sse_structural_fingerprint(
    safe_apps: List[Dict[str, Any]],
    conflicts: List[Dict[str, Any]],
    docker_avail: bool = True,
    docker_err: str = "",
) -> str:
    """Build a structural digest ignoring volatile telemetry tick fields."""
    normalized_apps = []
    for a in safe_apps:
        entry = dict(a)
        for field in _SSE_VOLATILE_FIELDS:
            entry.pop(field, None)
        normalized_apps.append(entry)
    return json.dumps(
        {
            "apps": normalized_apps,
            "conflicts": conflicts,
            "docker_available": docker_avail,
            "docker_message": docker_err,
        },
        sort_keys=True,
        default=str,
    )


def _build_app_metrics(apps: List[Dict[str, Any]]) -> Dict[str, List[Any]]:
    """Build compact per-app telemetry tuples [cpu_percent, ram_mb, uptime_sec, stats_age_sec]."""
    return {
        a["id"]: [
            a.get("cpu_percent"),
            a.get("ram_mb"),
            a.get("uptime_sec"),
            a.get("stats_age_sec"),
        ]
        for a in apps
        if a.get("id")
    }


def _sse_event_name(raw_json: str) -> str:
    """Map serialized SSE payload type to named SSE event ('snapshot', 'stats', or 'message')."""
    try:
        msg_type = json.loads(raw_json).get("type")
        if msg_type in ("snapshot", "stats"):
            return msg_type
    except Exception:
        pass
    return "message"


def _safe_mode_sse_fields() -> Dict[str, Any]:
    is_safe = store.get_setting("safe_mode", "true").lower() == "true"
    remaining = None
    if not is_safe and _safe_mode_unlocked_at is not None:
        try:
            relock_sec = int(store.get_setting("auto_relock_seconds", "900"))
        except (ValueError, TypeError):
            relock_sec = 900
        if relock_sec > 0:
            remaining = max(0, int(relock_sec - (time.time() - _safe_mode_unlocked_at)))
    return {"safe_mode": is_safe, "unlock_remaining_sec": remaining}


def _enqueue_sse_message(msg_str: str) -> None:
    for q in list(_sse_subscribers):
        try:
            if q.full():
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            q.put_nowait(msg_str)
        except Exception:
            pass


def _broadcast_sse_message(payload: Dict[str, Any]) -> None:
    if not _sse_subscribers:
        return
    msg_str = json.dumps(payload)
    loop = _main_event_loop
    if loop is not None and loop.is_running():
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        if running is not loop:
            loop.call_soon_threadsafe(_enqueue_sse_message, msg_str)
            return
    _enqueue_sse_message(msg_str)


def _auto_relock_safe_mode_if_expired() -> bool:
    """Re-lock safe mode when its unlock timeout expires and notify SSE clients."""
    global _safe_mode_unlocked_at
    if _safe_mode_unlocked_at is None:
        return False
    current_mode = store.get_setting("safe_mode", "true").lower()
    if current_mode != "false":
        _safe_mode_unlocked_at = None
        return False
    try:
        relock_sec = int(store.get_setting("auto_relock_seconds", "900"))
    except (ValueError, TypeError):
        relock_sec = 900
    if relock_sec > 0 and (time.time() - _safe_mode_unlocked_at) >= relock_sec:
        store.set_setting("safe_mode", "true")
        _safe_mode_unlocked_at = None
        store.log_audit_event(
            user="system",
            action="auto_relock_safe_mode",
            target="Safe mode automatically re-locked after inactivity/timeout",
        )
        logger.info("Safe mode automatically re-locked.")
        _broadcast_sse_message({
            "type": "update",
            "safe_mode": True,
            "unlock_remaining_sec": None,
        })
        return True
    return False


def _sse_stats_fingerprint(stats: Dict[str, Any]) -> str:
    """Digest host stats excluding volatile timestamp and history arrays."""
    clean = {}
    for k, v in stats.items():
        if k == "ts":
            continue
        if isinstance(v, dict):
            sub = dict(v)
            sub.pop("history", None)
            clean[k] = sub
        else:
            clean[k] = v
    return json.dumps(clean, sort_keys=True, default=str)


async def refresh_discovery():
    global _cached_apps, _cached_conflicts, _last_scan_time, _refresh_seq, _refresh_done_seq
    global _last_sse_structural_key, _last_sse_stats_key, _last_sse_app_metrics_key
    # Coalesce trigger bursts: waiters whose trigger is already covered by a
    # completed rebuild skip their own full merge (no sequential stampede).
    _refresh_seq += 1
    my_seq = _refresh_seq
    async with _scan_lock:
        if _refresh_done_seq >= my_seq:
            return
        covered_seq = _refresh_seq
        public_host = await asyncio.to_thread(_get_public_host)
        apps, conflicts = await asyncio.to_thread(merge_discovered_apps, store, public_host)
        events = await asyncio.to_thread(detect_changes, apps, conflicts, store)

        _cached_apps = apps
        _cached_conflicts = conflicts
        _last_scan_time = time.time()

        # Update stats off the event loop (psutil.disk_usage can stall on slow mounts)
        docker_running = sum(1 for a in apps if a.get("source") == "docker" and a.get("status") == "up")
        await asyncio.to_thread(
            collect_snapshot,
            containers_running=docker_running,
            listening_count=len(apps),
            conflict_count=len(conflicts),
        )

        # Split SSE broadcasts: emit `snapshot` only on structural changes (or events),
        # otherwise emit lightweight `stats` telemetry ticks (skipping identical idle ticks).
        if _sse_subscribers:
            docker_avail, docker_err = await asyncio.to_thread(is_docker_available)

            safe_apps = [redact_app_for_summary(a) for a in _cached_apps]
            structural_key = _sse_structural_fingerprint(safe_apps, _cached_conflicts, docker_avail, docker_err)
            apps_changed = bool(events) or structural_key != _last_sse_structural_key
            _last_sse_structural_key = structural_key

            stats = await asyncio.to_thread(
                get_current_stats,
                containers_running=docker_running,
                listening_count=len(apps),
                conflict_count=len(conflicts),
                include_history=apps_changed,
            )

            safe_mode_fields = await asyncio.to_thread(_safe_mode_sse_fields)
            app_metrics = _build_app_metrics(safe_apps)
            stats_key = _sse_stats_fingerprint(stats)
            metrics_key = json.dumps(app_metrics, sort_keys=True, default=str)

            if apps_changed:
                _last_sse_stats_key = stats_key
                _last_sse_app_metrics_key = metrics_key
                msg: Dict[str, Any] = {
                    "type": "snapshot",
                    "apps": safe_apps,
                    "conflicts": _cached_conflicts,
                    "stats": stats,
                    "docker_status": {
                        "available": docker_avail,
                        "message": docker_err,
                    },
                    "last_scan": _last_scan_time,
                    "app_metrics": app_metrics,
                    **safe_mode_fields,
                }
                if events:
                    msg["events_latest_ts"] = max(float(e.get("ts") or 0.0) for e in events) or time.time()
                _broadcast_sse_message(msg)
            elif stats_key != _last_sse_stats_key or metrics_key != _last_sse_app_metrics_key:
                _last_sse_stats_key = stats_key
                _last_sse_app_metrics_key = metrics_key
                msg = {
                    "type": "stats",
                    "stats": stats,
                    "last_scan": _last_scan_time,
                    "app_metrics": app_metrics,
                    **safe_mode_fields,
                }
                _broadcast_sse_message(msg)
        _refresh_done_seq = covered_seq


_real_refresh_discovery = refresh_discovery


def redact_app_for_summary(app_dict: Dict[str, Any]) -> Dict[str, Any]:
    """Strip or redact sensitive execution info (env, start_cmd) for summary payloads."""
    clean = dict(app_dict)
    if "env" in clean:
        clean["env_keys"] = list(clean["env"].keys()) if isinstance(clean["env"], dict) else []
        clean.pop("env", None)
    clean.pop("start_cmd", None)
    clean.pop("stop_cmd", None)
    clean.pop("update_cmd", None)
    clean.pop("custom_headers", None)
    clean.pop("cmdline", None)
    clean.pop("cwd", None)
    if isinstance(clean.get("labels"), dict):
        clean["labels"] = {
            k: v for k, v in clean["labels"].items()
            if k.startswith(("com.docker.compose.", "portly.", "org.opencontainers.image."))
        }
    return clean


def mask_sensitive_env(env_dict: Dict[str, Any]) -> Dict[str, str]:
    """Mask sensitive environment variable values."""
    if not isinstance(env_dict, dict):
        return {}
    sensitive_patterns = ("pass", "secret", "key", "token", "auth", "pwd", "credential")
    masked = {}
    for k, v in env_dict.items():
        v_str = str(v)
        k_lower = k.lower()
        if any(p in k_lower for p in sensitive_patterns) or len(v_str) > 30:
            masked[k] = "********"
        else:
            masked[k] = v_str
    return masked


def _write_scheduled_backup() -> Optional[str]:
    """Write a secret-masked JSON backup if PORTLY_BACKUP_INTERVAL_HOURS elapsed; keep newest N."""
    try:
        hours = float(os.getenv("PORTLY_BACKUP_INTERVAL_HOURS", "0"))
        keep = max(1, int(os.getenv("PORTLY_BACKUP_KEEP", "7")))
    except ValueError:
        return None
    if hours <= 0:
        return None
    bdir = os.path.join(os.path.dirname(store.db_path), "backups")
    os.makedirs(bdir, exist_ok=True)
    files = sorted(f for f in os.listdir(bdir) if f.startswith("portly-backup-") and f.endswith(".json"))
    if files and time.time() - os.path.getmtime(os.path.join(bdir, files[-1])) < hours * 3600:
        return None
    settings = store.get_settings()
    if settings.get("webhook_url"):
        settings["webhook_url"] = "https://********"
    if settings.get("smtp_password"):
        settings["smtp_password"] = "********"
    masked = [
        {**ca, **{k: {x: "********" for x in ca[k]} for k in ("env", "custom_headers") if isinstance(ca.get(k), dict)}}
        for ca in store.get_custom_apps()
    ]
    data = {
        "categories": store.get_categories(), "rules": store.get_rules(), "custom_apps": masked,
        "views": store.get_views(), "app_overrides": store.get_all_app_overrides(), "settings": settings,
        "port_reservations": store.get_port_reservations(), "compose_stacks": store.get_compose_stacks(),
    }
    path = os.path.join(bdir, time.strftime("portly-backup-%Y%m%d-%H%M%S.json"))
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(data, fh)
    os.chmod(path, 0o600)
    for old in sorted(set(files + [os.path.basename(path)]))[:-keep]:
        os.remove(os.path.join(bdir, old))
    store.log_event("backup_scheduled", f"Scheduled backup written: {os.path.basename(path)}", actor="system")
    return path


def _record_periodic_telemetry_if_due() -> None:
    """Persist a periodic host telemetry sample to SQLite if >=15 min since last sample."""
    now = time.time()
    latest_ts = store.get_latest_telemetry_ts()
    if (now - latest_ts) < 900:
        return
    try:
        retention_days = max(1, min(365, int(store.get_setting("telemetry_retention_days", "30"))))
    except (ValueError, TypeError):
        retention_days = 30
    docker_running = sum(1 for a in _cached_apps if a.get("source") == "docker" and a.get("status") == "up")
    snap = collect_snapshot(
        containers_running=docker_running,
        listening_count=len(_cached_apps),
        conflict_count=len(_cached_conflicts),
    )
    store.record_telemetry_sample(snap, retention_days=retention_days)


async def _background_maintenance_step(maintenance_tick: int) -> None:
    """Run one periodic safe-mode relock and DB retention maintenance pass."""
    await asyncio.to_thread(_auto_relock_safe_mode_if_expired)

    if maintenance_tick % 60 == 0:
        try:
            await asyncio.to_thread(_write_scheduled_backup)
        except Exception as e:
            logger.warning(f"Scheduled backup failed: {e}")
        try:
            await asyncio.to_thread(_record_periodic_telemetry_if_due)
        except Exception as e:
            logger.debug(f"Periodic telemetry sample skipped: {e}")

    # Expired session and event pruning (every 5 minutes = 60 ticks * 5s)
    if maintenance_tick % 60 == 0:
        try:
            await asyncio.to_thread(auth.prune_expired_sessions)
        except Exception as e:
            logger.warning(f"Error pruning expired sessions: {e}")
        try:
            await asyncio.to_thread(store.prune_events)
        except Exception as e:
            logger.warning(f"Error pruning events: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _main_event_loop
    try:
        _main_event_loop = asyncio.get_running_loop()
    except RuntimeError:
        pass

    # Prime the public-host cache (also picked up lazily on first request).
    _invalidate_public_host_cache()
    _get_public_host()

    if os.getenv("PORTLY_TESTING") == "1":
        yield
        return

    set_activity_probe(_is_dashboard_active)
    set_active_clients(len(_sse_subscribers))
    enable_docker_background_workers()
    # Initial scan + one-shot startup WebProbe sweep so HTTP listeners are classified
    # before dashboard clients connect instead of dribbling snapshots over the first minute.
    await refresh_discovery()
    try:
        if await _probe_unprobed_listeners(limit=64) > 0:
            await refresh_discovery()
    except Exception as e:
        logger.debug(f"Initial WebProbe sweep skipped: {e}")
    gc.collect()

    # Restore the auto-relock window after a restart: unlock state lives in the
    # DB, so a timed unlock must not become permanent across restarts.
    global _safe_mode_unlocked_at
    if store.get_setting("safe_mode", "true").lower() == "false":
        try:
            if int(store.get_setting("auto_relock_seconds", "0")) > 0:
                _safe_mode_unlocked_at = time.time()
        except (ValueError, TypeError):
            pass

    # Auto-start on boot custom apps
    for ca in store.get_custom_apps():
        if ca.get("start_on_boot") and ca.get("start_cmd"):
            try:
                await asyncio.to_thread(process_actions.start_custom_app, f"custom:{ca['id']}", store, internal=True)
            except Exception as e:
                logger.warning(f"Failed to auto-start custom app {ca['id']} on boot: {e}")

    # Background refresh loop (scales down polling when zero dashboard clients are active)
    async def background_poller():
        def _read_poller_cfg():
            try:
                iv = float(store.get_setting("refresh_interval", "3"))
            except ValueError:
                iv = 3.0
            auto_ref = store.get_setting("auto_refresh", "true").lower() == "true"
            wants_events = (
                store.get_setting("webhook_enabled", "false").lower() == "true"
                or store.get_setting("notify_new_ports", "false").lower() == "true"
            )
            return iv, auto_ref, wants_events

        while True:
            interval, auto_refresh, wants_events = await asyncio.to_thread(_read_poller_cfg)
            sleep_sec = poller_sleep_seconds(interval, _is_dashboard_active(), wants_events)
            await asyncio.sleep(sleep_sec)
            if auto_refresh:
                try:
                    await refresh_discovery()
                except Exception as e:
                    logger.warning(f"Error in background discovery refresh: {e}")

    async def background_health_poller():
        last_check: Dict[str, float] = {}
        last_tls_check: Dict[str, float] = {}
        while True:
            await asyncio.sleep(10.0 if _is_dashboard_active() else 60.0)
            try:
                await poll_health_and_tls_once(last_check, last_tls_check)
            except Exception as e:
                logger.debug(f"Error in background health poller: {e}")

    # Background session and safe-mode auto-relock maintenance
    async def background_maintenance():
        maintenance_tick = 0
        while True:
            # Sleep 30s when safe mode is already locked to avoid needless idle wakeups.
            sleep_sec = 5.0 if _safe_mode_unlocked_at is not None else 30.0
            await asyncio.sleep(sleep_sec)
            maintenance_tick += 1 if sleep_sec <= 5.0 else 6
            await _background_maintenance_step(maintenance_tick)

    poller_task = asyncio.create_task(background_poller())
    health_task = asyncio.create_task(background_health_poller())
    maint_task = asyncio.create_task(background_maintenance())
    try:
        yield
    finally:
        set_active_clients(0)
        shutdown_docker_background_workers()
        favicon_module.shutdown_favicon_executor()
        poller_task.cancel()
        health_task.cancel()
        maint_task.cancel()


app = FastAPI(title="Portly API", version=__version__, lifespan=lifespan)

def _dashboard_origins() -> set:
    """Origins allowed to call the dashboard: explicit config or the app's own host/port."""
    explicit = os.environ.get("PORTLY_CORS_ORIGINS", "").strip()
    if explicit:
        return {o.strip().rstrip("/") for o in explicit.split(",") if o.strip()}
    port = os.environ.get("PORTLY_PORT", "5533")
    hosts = {"localhost", "127.0.0.1"}
    for h in os.environ.get("PORTLY_ALLOWED_HOSTS", "").split(","):
        if h.strip():
            hosts.add(h.strip().lower())
    bind = os.environ.get("PORTLY_HOST", "").lower()
    if bind and bind not in ("0.0.0.0", "::"):
        hosts.add(bind)
    pub = _get_public_host()
    if pub:
        parsed = urlparse(f"//{pub}").hostname
        if parsed:
            hosts.add(parsed.lower())
    # Vite dev ports are only trusted in dev/test — never in the production allowlist.
    dev_mode = os.getenv("PORTLY_TESTING") == "1" or os.getenv("PORTLY_DEV") == "1"
    origins = set()
    for h in hosts:
        for scheme in ("http", "https"):
            origins.add(f"{scheme}://{h}:{port}")
            if dev_mode and h in ("localhost", "127.0.0.1"):
                origins.add(f"{scheme}://{h}:5173")  # Vite dev server (proxied to the API)
    if pub:
        pub_lower = pub.lower()
        origins.add(f"https://{pub_lower}")
        origins.add(f"http://{pub_lower}")
    return origins


class _DynamicCORSMiddleware(CORSMiddleware):
    """Evaluate allowed CORS origins dynamically so public_host updates apply live."""

    _TEST_ORIGIN_RE = re.compile(r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$")

    def is_allowed_origin(self, origin: str) -> bool:
        if os.getenv("PORTLY_TESTING") == "1" and self._TEST_ORIGIN_RE.fullmatch(origin):
            return True
        return origin.rstrip("/").lower() in {o.lower() for o in _dashboard_origins()}


_cors_origins = _dashboard_origins()
app.add_middleware(
    _DynamicCORSMiddleware,
    allow_origins=sorted(_cors_origins),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.add_middleware(GZipMiddleware, minimum_size=1024)


@app.middleware("http")
async def _sse_no_gzip(request: Request, call_next):
    # Keep SSE uncompressed: gzip buffering would delay live events.
    if request.url.path == "/api/stream":
        request.scope["headers"] = [(k, v) for k, v in request.scope["headers"] if k.lower() != b"accept-encoding"]
    return await call_next(request)


def _parse_host(header: str) -> str:
    """Extract a bare host from a Host/Origin netloc (handles [v6]:port, host:port, bare)."""
    if not header:
        return ""
    header = header.strip().lower()
    if header.startswith("["):
        end = header.find("]")
        return header[1:end] if end != -1 else header[1:]
    if header.count(":") == 1:
        return header.rsplit(":", 1)[0]
    return header


def _is_ip_literal(value: str) -> bool:
    try:
        ipaddress.ip_address(value)
        return True
    except ValueError:
        return False


def _allowed_host_set() -> tuple:
    """Allowed Host values plus explicit `*.example.com` wildcard suffixes."""
    allowed_hosts = {"127.0.0.1", "localhost", "::1", "testserver", "testclient"}
    wildcards = set()

    env_allowed = os.getenv("PORTLY_ALLOWED_HOSTS", "")
    if env_allowed:
        for h in env_allowed.split(","):
            entry = _parse_host(h.strip())
            if not entry:
                continue
            if entry.startswith("*."):
                wildcards.add(entry[2:])
            else:
                allowed_hosts.add(entry)

    bind_host = os.getenv("PORTLY_HOST", "")
    if bind_host and bind_host not in ("0.0.0.0", "::"):
        allowed_hosts.add(_parse_host(bind_host))

    pub_host = _get_public_host()
    if pub_host:
        pub_parsed = urlparse(f"//{pub_host}").hostname
        if pub_parsed:
            allowed_hosts.add(pub_parsed.lower())

    return allowed_hosts, wildcards


def _host_is_allowed(host_header: str, allowed_hosts: set, wildcards: set) -> bool:
    if not host_header:
        return True
    if _is_ip_literal(host_header):
        # Loopback stays allowed for local healthchecks; with an explicit
        # allowlist configured, other IP literals must be listed too.
        if os.getenv("PORTLY_ALLOWED_HOSTS", "").strip():
            return host_header in ("127.0.0.1", "::1") or host_header in allowed_hosts
        return True
    if host_header in allowed_hosts:
        return True
    # Only an explicit `*.example.com` entry matches subdomains.
    return any(host_header.endswith(f".{w}") for w in wildcards)


_SECURITY_HEADERS = {
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
    "Content-Security-Policy": (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; "
        "connect-src 'self'; "
        "font-src 'self' data:; "
        "object-src 'none'; "
        "frame-ancestors 'none';"
    ),
}


def _apply_security_headers(response: Response) -> Response:
    for key, value in _SECURITY_HEADERS.items():
        response.headers[key] = value
    return response


def _apply_cache_headers(request: Request, response: Response) -> Response:
    path = request.url.path
    if path.startswith("/assets/"):
        # Vite emits content-hashed filenames: safe to cache forever.
        response.headers.setdefault("Cache-Control", "public, max-age=31536000, immutable")
    elif not path.startswith("/api/") and (
        path in ("/", "/index.html", "/sw.js", "/manifest.webmanifest", "/manifest.json")
        or "." not in path.rsplit("/", 1)[-1]
    ):
        # SPA shell, service worker and manifest must revalidate so an upgrade
        # is picked up; extensionless paths all serve index.html.
        response.headers.setdefault("Cache-Control", "no-cache")
    return response


# Security Headers & CSRF / Host Validation Middleware
@app.middleware("http")
async def security_and_csrf_middleware(request: Request, call_next):
    # 1. Host Validation (never disabled by PORTLY_ALLOW_INSECURE_BIND: that
    # flag only says "bind without an admin", not "skip DNS-rebinding defence").
    host_header = _parse_host(request.headers.get("host", ""))
    allowed_hosts, wildcards = _allowed_host_set()

    if not _host_is_allowed(host_header, allowed_hosts, wildcards) and os.getenv("PORTLY_TESTING") != "1":
        return _apply_security_headers(JSONResponse(
            status_code=400,
            content={"code": "INVALID_HOST", "message": f"Host '{host_header}' is not allowed. Set PORTLY_ALLOWED_HOSTS={host_header} or set Public host in Settings."}
        ))

    # Proxy headers without trusted-proxy config are ignored, but surface them
    # once so the operator knows lockout and Secure cookies are degraded.
    if request.headers.get("x-forwarded-for") and not _trusted_proxy_ips():
        _warn_untrusted_forwarded_for_once()

    # 2. CSRF Protection on Mutating Requests.
    # The public X-Portly-Client header is kept for same-origin fetch
    # compatibility but is NOT a trust signal: cross-origin requests are always
    # validated from Origin/Referer, even when the header is present.
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        origin = request.headers.get("origin")
        referer = request.headers.get("referer")
        sec_site = (request.headers.get("sec-fetch-site") or "").lower()

        if sec_site == "cross-site":
            return _apply_security_headers(JSONResponse(
                status_code=403,
                content={"code": "CSRF_DETECTED", "message": "Cross-site request blocked."}
            ))
        # Same-origin is always valid, even when the bound port or public host
        # differs from what was known at import time (reverse proxy, CLI port).
        own_origin = f"{request.url.scheme}://{request.headers.get('host', '')}".rstrip("/")

        def _same_host(value: str) -> bool:
            # Full host+port match (scheme may differ behind a TLS-terminating
            # proxy): a different port on the same host is a different origin —
            # any local web app could otherwise CSRF us.
            parsed = urlparse(value)
            return bool(parsed.netloc) and parsed.netloc.lower() == request.headers.get("host", "").lower()

        allowed_origins = {o.lower() for o in _dashboard_origins()}

        if origin:
            if origin.strip().lower() == "null":
                return _apply_security_headers(JSONResponse(
                    status_code=403,
                    content={"code": "CSRF_DETECTED", "message": "Origin 'null' is not authorized."}
                ))
            if (origin.rstrip("/").lower() not in allowed_origins
                    and origin.rstrip("/").lower() != own_origin.lower()
                    and not _same_host(origin)):
                return _apply_security_headers(JSONResponse(
                    status_code=403,
                    content={"code": "CSRF_DETECTED", "message": f"Origin '{origin}' is not authorized."}
                ))
        elif referer:
            ref = urlparse(referer)
            ref_origin = f"{ref.scheme}://{ref.netloc}".rstrip("/")
            if (ref_origin.lower() not in allowed_origins
                    and ref_origin.lower() != own_origin.lower()
                    and not _same_host(ref_origin)):
                return _apply_security_headers(JSONResponse(
                    status_code=403,
                    content={"code": "CSRF_DETECTED", "message": f"Referer '{referer}' is not authorized."}
                ))
        elif os.getenv("PORTLY_TESTING") != "1":
            # Explicit Authorization: Bearer tokens are immune to ambient cookie CSRF,
            # provided no unverified session cookie fallback can occur.
            auth_hdr = (request.headers.get("authorization") or "").strip()
            bearer_ok = False
            if auth_hdr.lower().startswith("bearer "):
                bearer_token = auth_hdr[7:].strip()
                if bearer_token:
                    if request.cookies.get("portly_session"):
                        bearer_ok = bool(auth.validate_session(bearer_token))
                    else:
                        bearer_ok = True
            if not bearer_ok:
                return _apply_security_headers(JSONResponse(
                    status_code=403,
                    content={"code": "CSRF_DETECTED", "message": "Mutating requests must include an Origin or Referer header."}
                ))

    response = await call_next(request)
    _apply_security_headers(response)
    _apply_cache_headers(request, response)
    return response


def _trusted_proxy_ips() -> set:
    return {p.strip().lower() for p in os.getenv("PORTLY_TRUSTED_PROXIES", "").split(",") if p.strip()}


_forwarded_for_warned = False
_untrusted_forwarded_for_seen = False


def _warn_untrusted_forwarded_for_once():
    global _forwarded_for_warned, _untrusted_forwarded_for_seen
    _untrusted_forwarded_for_seen = True
    if _forwarded_for_warned:
        return
    _forwarded_for_warned = True
    logger.warning(
        "X-Forwarded-For received but PORTLY_TRUSTED_PROXIES is empty: client IPs "
        "are the proxy's address, so login lockout is shared and Secure cookies "
        "may be missing. Set PORTLY_TRUSTED_PROXIES to the proxy IP."
    )


def _is_secure_request(request: Request) -> bool:
    """True when the browser reaches us over TLS (directly or via a trusted proxy)."""
    if request.url.scheme == "https":
        return True
    if os.getenv("PORTLY_COOKIE_SECURE", "").lower() in ("true", "1"):
        return True
    peer = (request.client.host if request.client else "").lower()
    forwarded_proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    return forwarded_proto == "https" and peer in _trusted_proxy_ips()


def get_client_ip(request: Request) -> str:
    peer = request.client.host if request.client else "127.0.0.1"
    xf = request.headers.get("x-forwarded-for")
    if not xf:
        return peer
    trusted = _trusted_proxy_ips()
    if trusted:
        # Only configured proxies may set X-Forwarded-For; walk right-to-left
        # so an attacker cannot inject a fake leftmost entry.
        if peer.lower() not in trusted:
            return peer
        for candidate in reversed([p.strip() for p in xf.split(",") if p.strip()]):
            if candidate.lower() not in trusted:
                return candidate
        return peer
    # No trusted proxies configured: X-Forwarded-For is client-controlled and
    # must never influence rate-limit keys or setup-trust decisions.
    _warn_untrusted_forwarded_for_once()
    return peer


def _is_remote_request(request: Request) -> bool:
    """Remote for setup-trust purposes: non-loopback peer, or an untrusted proxy
    header (a direct local client never sends X-Forwarded-For)."""
    client_host = get_client_ip(request)
    if client_host not in ("127.0.0.1", "::1", "localhost", "testclient"):
        return True
    return bool(request.headers.get("x-forwarded-for")) and not _trusted_proxy_ips()


def get_current_user(
    request: Request,
    session_token: Optional[str] = Cookie(None, alias="portly_session"),
    authorization: Optional[str] = Header(None)
) -> Optional[Dict[str, Any]]:
    # 1. Bearer token
    if authorization and authorization.startswith("Bearer "):
        token = authorization.split(" ", 1)[1]
        sess = auth.validate_session(token)
        if sess:
            return sess

    # 2. Cookie
    if session_token:
        sess = auth.validate_session(session_token)
        if sess:
            return sess

    # 3. If no users exist yet
    if store.get_user_count() == 0:
        mode = os.getenv("PORTLY_MODE", "desktop").lower()
        host = os.getenv("PORTLY_HOST", "127.0.0.1")
        allow_insecure = os.getenv("PORTLY_ALLOW_INSECURE_BIND", "false").lower() in ("true", "1")
        is_remote = _is_remote_request(request)

        # When binding to 0.0.0.0, in server mode, or accessed remotely, require setup
        if (mode == "server" or host in ("0.0.0.0", "::") or is_remote) and not allow_insecure:
            return {"user_id": "setup", "username": "setup", "role": "setup"}

        return {"user_id": "setup", "username": "admin", "role": "admin"}

    return None


def require_auth(current_user: Optional[Dict[str, Any]] = Depends(get_current_user)) -> Dict[str, Any]:
    if not current_user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "UNAUTHORIZED", "message": "Authentication required", "hint": "Please log in"}
        )
    if current_user.get("role") == "setup":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "SETUP_REQUIRED", "message": "Initial admin setup required before performing mutations.", "hint": "Create an admin account via /api/auth/setup"}
        )
    return current_user


def require_admin(current_user: Dict[str, Any] = Depends(require_auth)) -> Dict[str, Any]:
    if current_user.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "FORBIDDEN", "message": "Admin privileges required for this action", "hint": "Viewers cannot mutate apps"}
        )
    return current_user


# Connect docker event listener to refresh discovery
def on_docker_event():
    try:
        global _main_event_loop
        loop = _main_event_loop
        if not loop or not loop.is_running():
            try:
                loop = asyncio.get_running_loop()
            except RuntimeError:
                try:
                    loop = asyncio.get_event_loop()
                except RuntimeError:
                    loop = None
        if loop and loop.is_running():
            asyncio.run_coroutine_threadsafe(refresh_discovery(), loop)
    except Exception as e:
        logger.warning(f"Error dispatching docker event to event loop: {e}")

set_on_docker_event(on_docker_event)


# ---------------- API MODELS ----------------

class AppPatchModel(BaseModel):
    name: Optional[str] = None
    icon: Optional[str] = None
    category_id: Optional[str] = None
    tags: Optional[List[str]] = None
    notes: Optional[str] = None
    pinned: Optional[bool] = None
    hidden: Optional[bool] = None
    sort_order: Optional[int] = None
    url_override: Optional[str] = None


class BulkActionModel(BaseModel):
    ids: List[str]
    action: str  # move, tag, pin, unpin, hide, unhide, start, stop, restart
    category_id: Optional[str] = None
    tag: Optional[str] = None


class AppReorderModel(BaseModel):
    app_ids: List[str]


class CustomAppModel(BaseModel):
    id: Optional[str] = None
    name: str
    host: str = "localhost"
    port: int
    health_path: str = "/health"
    health_interval: int = 30
    start_cmd: Optional[str] = None
    stop_cmd: Optional[str] = None
    workdir: Optional[str] = None
    log_file: Optional[str] = None
    start_on_boot: bool = False
    env: Dict[str, str] = Field(default_factory=dict)
    update_cmd: Optional[str] = None
    expected_status: Optional[str] = "200,204,301,302"
    custom_headers: Dict[str, str] = Field(default_factory=dict)


class PortChangeModel(BaseModel):
    host_port: int
    bind: str = "0.0.0.0"


class MultiPortItem(BaseModel):
    container_port: str
    host_port: int
    bind: str = "0.0.0.0"


class MultiPortChangeModel(BaseModel):
    mappings: List[MultiPortItem]


class ComposeActionModel(BaseModel):
    action: str = "restart"


class DeployContainerModel(BaseModel):
    image: str
    name: str
    ports: Dict[str, Any] = {}
    env: Dict[str, str] = {}
    volumes: List[str] = []
    restart_policy: str = "unless-stopped"


class RuleModel(BaseModel):
    id: Optional[str] = None
    category_id: str
    field: str
    operator: str
    value: str
    priority: int = 10


class CategoryModel(BaseModel):
    id: str
    name: str
    color: str
    mode: str = "manual"
    sort_order: int = 0


class ViewModel(BaseModel):
    id: str
    name: str
    filters: Dict[str, Any] = Field(default_factory=dict)
    sort: Dict[str, Any] = Field(default_factory=dict)
    group_by: str = "none"
    view_type: str = "table"
    columns: List[str] = Field(default_factory=list)


class LoginModel(BaseModel):
    username: str
    password: str
    totp_code: Optional[str] = None


class TotpVerifyModel(BaseModel):
    code: str
    password: str


class TotpDisableModel(BaseModel):
    password: str
    code: Optional[str] = None


class SetupModel(BaseModel):
    username: str
    password: str
    setup_token: Optional[str] = None


class UserCreateModel(BaseModel):
    username: str
    password: str
    role: str = "viewer"


class UserRoleModel(BaseModel):
    role: str


class UserPasswordModel(BaseModel):
    new_password: str
    current_password: Optional[str] = None


class PreflightModel(BaseModel):
    compose_content: Optional[str] = None
    command: Optional[str] = None
    ports: Optional[List[int]] = None


class ExecModel(BaseModel):
    command: str
    timeout: int = 10


class WebhookTestModel(BaseModel):
    url: Optional[str] = None
    type: Optional[str] = None
    event: Optional[str] = "test"


class PortReservationModel(BaseModel):
    port: int = Field(..., ge=1, le=65535)
    proto: str = Field(default="tcp")
    name: str = Field(..., min_length=1)
    service: Optional[str] = Field(default="")
    description: Optional[str] = Field(default="")


class ComposeStackModel(BaseModel):
    name: str = Field(..., min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9_\-]+$")
    compose_yaml: str = Field(..., min_length=1)
    force: bool = False


class StackActionModel(BaseModel):
    action: str = Field(..., pattern=r"^(up|down|restart|stop)$")


# ---------------- API ROUTES ----------------

# Minimal Health Endpoint (P0-1 & Docker HEALTHCHECK)
@app.get("/api/health")
async def healthcheck_endpoint():
    age = (time.time() - _last_scan_time) if _last_scan_time else None
    fresh = os.getenv("PORTLY_TESTING") == "1" or (age is not None and age < 120)
    return {
        "status": "ok" if fresh else "degraded",
        "ok": fresh,
        "last_scan_age_sec": round(age, 1) if age is not None else None,
        "time": time.time(),
    }


# 1. Apps unified list & detail
@app.get("/api/apps")
async def get_apps(
    source: Optional[str] = None,
    status_filter: Optional[str] = Query(None, alias="status"),
    category_id: Optional[str] = None,
    bind: Optional[str] = None,
    search: Optional[str] = None,
    include_hidden: bool = False,
    sort_by: str = "port",
    sort_dir: str = "asc",
    user: Dict[str, Any] = Depends(require_auth)
):
    _mark_client_activity()
    apps = list(_cached_apps)

    if not include_hidden:
        apps = [a for a in apps if not a.get("hidden")]

    if source:
        apps = [a for a in apps if a.get("source", "").lower() == source.lower()]

    if status_filter:
        apps = [a for a in apps if a.get("status", "").lower() == status_filter.lower()]

    if category_id:
        apps = [a for a in apps if a.get("category_id") == category_id]

    if bind:
        apps = [a for a in apps if a.get("bind") == bind]

    if search:
        s = search.lower()
        apps = [
            a for a in apps
            if s in a.get("name", "").lower()
            or s in str(a.get("port", ""))
            or s in a.get("process_name", "").lower()
            or s in a.get("image", "").lower()
            or any(s in t.lower() for t in a.get("tags", []))
        ]

    # Sorting
    reverse = (sort_dir.lower() == "desc")
    if sort_by == "port":
        apps.sort(key=lambda a: a.get("port", 0), reverse=reverse)
    elif sort_by == "name":
        apps.sort(key=lambda a: a.get("name", "").lower(), reverse=reverse)
    elif sort_by == "cpu":
        apps.sort(key=lambda a: a.get("cpu_percent", 0.0), reverse=reverse)
    elif sort_by == "ram":
        apps.sort(key=lambda a: a.get("ram_mb", 0.0), reverse=reverse)
    elif sort_by == "uptime":
        apps.sort(key=lambda a: a.get("uptime_sec", 0), reverse=reverse)
    elif sort_by == "status":
        apps.sort(key=lambda a: a.get("status", ""), reverse=reverse)
    elif sort_by == "category":
        apps.sort(key=lambda a: a.get("category_id", ""), reverse=reverse)

    # Redact sensitive execution params from list
    safe_apps = [redact_app_for_summary(a) for a in apps]
    docker_avail, docker_err = await asyncio.to_thread(is_docker_available)

    return {
        "apps": safe_apps,
        "total": len(safe_apps),
        "conflicts": _cached_conflicts,
        "docker_status": {
            "available": docker_avail,
            "message": docker_err,
        },
        "last_scan": _last_scan_time,
    }


def _docker_container_name(app_id: str) -> str:
    """Extract and validate the non-empty container name from a 'docker:<name>' ID."""
    parts = app_id.split(":")
    container_name = parts[1].strip() if len(parts) > 1 else ""
    if not container_name:
        raise HTTPException(
            status_code=400,
            detail={"code": "INVALID_ID", "message": "Invalid container app id"},
        )
    return container_name


@app.get("/api/apps/{app_id:path}/logs")
async def get_logs_endpoint(
    app_id: str,
    tail: int = 500,
    follow: bool = False,
    user: Dict[str, Any] = Depends(require_admin)
):
    if app_id.startswith("docker:"):
        c_name = _docker_container_name(app_id)
        lines = await asyncio.to_thread(docker_actions.get_container_logs, c_name, tail=tail, follow=False)
    elif app_id.startswith("custom:"):
        lines = await asyncio.to_thread(process_actions.get_custom_app_logs, app_id, store, tail=tail)
    else:
        lines = [f"Direct log capture is not available for host process '{app_id}'."]

    return {"lines": lines, "count": len(lines)}


def _find_target_app(app_id: str) -> Optional[Dict[str, Any]]:
    """Locate an app from the discovery cache or fall back to persistent store metadata."""
    for a in _cached_apps:
        if a["id"] == app_id:
            return a
    target = store.get_app(app_id)
    if app_id.startswith("custom:"):
        ca = store.get_custom_app(app_id[len("custom:"):])
        if ca:
            merged = dict(ca)
            if target:
                merged.update({k: v for k, v in target.items() if v is not None})
            merged["id"] = app_id
            merged.setdefault("source", "custom")
            return merged
    return target


def _resolve_upstream_host(target_app: Dict[str, Any]) -> str:
    """Prefer explicit non-wildcard host (e.g. remote custom app) before falling back to bind."""
    for key in ("host", "bind"):
        bare = unbracket_host(target_app.get(key))
        if bare and bare not in ("0.0.0.0", "::"):
            return bare
    return "127.0.0.1"


async def poll_health_and_tls_once(
    last_check: Dict[str, float],
    last_tls_check: Dict[str, float],
    tls_interval: float = 300.0,
) -> None:
    """Run one non-blocking cycle of custom-app health checks, process reaping, and TLS cert caching."""
    await asyncio.to_thread(process_actions.reap_exited_processes)
    now = time.time()
    custom_apps = await asyncio.to_thread(store.get_custom_apps)
    overrides = await asyncio.to_thread(store.get_all_app_overrides)

    due_apps = []
    for ca in custom_apps:
        try:
            interval = max(10, int(ca.get("health_interval", 30)))
        except (TypeError, ValueError):
            interval = 30
        app_id = f"custom:{ca['id']}"
        if now - last_check.get(app_id, 0) >= interval:
            target_ca = dict(ca)
            ov = overrides.get(app_id) or {}
            if ov.get("url_override") and not target_ca.get("url_override"):
                target_ca["url_override"] = ov["url_override"]
            target_ca["has_tls"] = bool(ca.get("has_tls") or (ca.get("port") in (443, 8443)))
            due_apps.append((app_id, target_ca))

    if due_apps:
        sem = asyncio.Semaphore(6)

        async def _bounded_check(ca):
            async with sem:
                return await asyncio.to_thread(check_app_health, ca)

        results = await asyncio.gather(*(_bounded_check(ca) for _, ca in due_apps))
        health_batch = []
        for (app_id, _), res in zip(due_apps, results):
            last_check[app_id] = now
            if res:
                ok = bool(res.get("ok", False))
                health_batch.append({
                    "app_id": app_id,
                    "ok": ok,
                    "latency_ms": float(res.get("latency_ms", 0.0)),
                    "status": res.get("status") or ("up" if ok else "down"),
                    "http_code": res["http_code"] if "http_code" in res else (res.get("code") or 0),
                    "error": res.get("error") or res.get("message") or "",
                })
        if health_batch:
            await asyncio.to_thread(store.record_health_batch, health_batch)

    tls_candidates: Dict[str, Dict[str, Any]] = {}
    for item in list(_cached_apps):
        if item.get("has_tls") and (item.get("port") or 0) > 0:
            tls_candidates[item["id"]] = item
    for ca in custom_apps:
        aid = f"custom:{ca['id']}"
        cport = ca.get("port") or 0
        if aid not in tls_candidates and cport > 0 and (ca.get("has_tls") or cport in (443, 8443)):
            tls_candidates[aid] = ca

    due_tls = []
    for aid, tapp in tls_candidates.items():
        if now - last_tls_check.get(aid, 0) >= tls_interval:
            host = _resolve_upstream_host(tapp)
            port = int(tapp["port"])
            if _is_safe_health_host(host):
                due_tls.append((aid, host, port))

    if due_tls:
        tls_sem = asyncio.Semaphore(4)

        async def _bounded_tls(host: str, port: int):
            async with tls_sem:
                return await asyncio.to_thread(tls_inspector.inspect_tls_certificate, host, port)

        tls_results = await asyncio.gather(
            *(_bounded_tls(host, port) for _, host, port in due_tls),
            return_exceptions=True,
        )
        for (aid, _, _), res in zip(due_tls, tls_results):
            last_tls_check[aid] = now
            if isinstance(res, dict):
                update_tls_cache(aid, res)
                if res.get("is_tls") and not res.get("error") and res.get("days_remaining") is not None:
                    for idx, cached_item in enumerate(_cached_apps):
                        if cached_item.get("id") == aid:
                            updated_item = dict(cached_item)
                            updated_item["tls_days_remaining"] = int(res["days_remaining"])
                            updated_item["tls_expired"] = bool(res.get("expired", False))
                            _cached_apps[idx] = updated_item
                            break

    # Probe up to 16 un-probed local listening TCP ports per cycle for is_web classification
    await _probe_unprobed_listeners(limit=16)


async def _probe_unprobed_listeners(limit: int = 16) -> int:
    wp = get_shared_web_probe()
    unprobed: List[Tuple[str, int]] = []
    seen_targets: Set[Tuple[str, int]] = set()
    for item in list(_cached_apps):
        if item.get("status") not in ("up", "conflict"):
            continue
        target = probe_target_for_app(item)
        if not target or target in seen_targets:
            continue
        seen_targets.add(target)
        if wp.cached(*target) is None:
            unprobed.append(target)
            if len(unprobed) >= limit:
                break
    if not unprobed:
        return 0
    sem = asyncio.Semaphore(12)

    async def _bounded_probe(host: str, port: int):
        async with sem:
            return await wp.probe(host, port)

    await asyncio.gather(*(_bounded_probe(h, p) for h, p in unprobed))
    return len(unprobed)


@app.get("/api/apps/{app_id:path}/proxy-config")
async def get_proxy_config_endpoint(
    app_id: str,
    format: Optional[str] = Query(None),
    domain: Optional[str] = Query(None),
    user: Dict[str, Any] = Depends(require_auth)
):
    target_app = await asyncio.to_thread(_find_target_app, app_id)

    if not target_app:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": f"App '{app_id}' not found"})

    port = target_app.get("port")
    if not port or port <= 0:
        raise HTTPException(status_code=400, detail={"code": "INVALID_PORT", "message": "App does not have an active listening port"})

    host = _resolve_upstream_host(target_app)
    configs_data = proxy_gen.generate_all_proxy_configs(
        name=target_app.get("name", "app"),
        port=port,
        host=host,
        domain=domain
    )

    if format:
        fmt = format.lower().strip()
        if fmt in configs_data["configs"]:
            return {
                "format": fmt,
                "config": configs_data["configs"][fmt],
                "domain": configs_data["domain"],
                "port": configs_data["port"],
                "router_name": configs_data["router_name"],
            }
        raise HTTPException(
            status_code=400,
            detail={"code": "INVALID_FORMAT", "message": f"Unsupported format '{format}'. Supported formats: caddy, nginx, traefik, traefik_yaml, traefik_labels, cloudflared"}
        )

    return configs_data


@app.get("/api/apps/{app_id:path}/favicon")
async def get_app_favicon_endpoint(app_id: str, user: Dict[str, Any] = Depends(require_auth)):
    target_app = await asyncio.to_thread(_find_target_app, app_id)

    if not target_app:
        svg_data, mime = favicon_module.get_fallback_svg(app_id.split(":")[-1])
        return Response(
            content=svg_data,
            media_type=mime,
            headers={
                "Cache-Control": "public, max-age=86400",
                "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
                "X-Content-Type-Options": "nosniff",
            }
        )

    icons_dir = os.path.join(DEFAULT_DATA_DIR, "icons")
    data, mime = await favicon_module.fetch_or_generate_app_icon_async(target_app, icons_dir)
    return Response(
        content=data,
        media_type=mime,
        headers={
            "Cache-Control": "public, max-age=86400",
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            "X-Content-Type-Options": "nosniff",
        }
    )


@app.post("/api/apps/{app_id:path}/favicon/refresh")
async def refresh_app_favicon_endpoint(app_id: str, user: Dict[str, Any] = Depends(require_admin)):
    icons_dir = os.path.join(DEFAULT_DATA_DIR, "icons")
    cleared = await asyncio.to_thread(favicon_module.invalidate_favicon_cache, app_id, icons_dir)
    return {"status": "ok", "app_id": app_id, "cleared": cleared}


@app.get("/api/apps/{app_id:path}/tls")
async def get_app_tls_endpoint(app_id: str, user: Dict[str, Any] = Depends(require_auth)):
    target_app = await asyncio.to_thread(_find_target_app, app_id)

    if not target_app:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": f"App '{app_id}' not found"})

    port = target_app.get("port")
    if not port or port <= 0:
        raise HTTPException(status_code=400, detail={"code": "INVALID_PORT", "message": "App does not have an active port"})

    host = _resolve_upstream_host(target_app)
    if not _is_safe_health_host(host):
        raise HTTPException(
            status_code=400,
            detail={"code": "UNSAFE_HOST", "message": "Refusing TLS inspection on blocked or link-local address"},
        )
    res = await asyncio.to_thread(tls_inspector.inspect_tls_certificate, host, port)
    update_tls_cache(app_id, res)
    return res


@app.post("/api/apps/{app_id:path}/exec")
async def exec_command_endpoint(
    app_id: str,
    data: ExecModel,
    user: Dict[str, Any] = Depends(require_admin)
):
    if not app_id.startswith("docker:"):
        raise HTTPException(
            status_code=400,
            detail={"code": "NOT_DOCKER", "message": "Command execution is only supported for Docker containers."}
        )
    container_name = _docker_container_name(app_id)
    exec_timeout = max(1, min(60, int(data.timeout or 10)))
    try:
        res = await asyncio.wait_for(
            asyncio.to_thread(
                docker_actions.exec_in_container,
                container_name,
                data.command,
                store=store,
                timeout=exec_timeout,
                actor=user.get("username", "admin"),
            ),
            timeout=float(exec_timeout)
        )
        return res
    except asyncio.TimeoutError:
        raise HTTPException(
            status_code=408,
            detail={"code": "TIMEOUT", "message": f"Command timed out after {exec_timeout} seconds."}
        )
    except PermissionError as pe:
        raise HTTPException(
            status_code=403,
            detail={"code": "SAFE_MODE_RESTRICTION", "message": str(pe)}
        )
    except ValueError as ve:
        raise HTTPException(
            status_code=400,
            detail={"code": "INVALID_COMMAND", "message": str(ve)}
        )
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail={"code": "EXEC_FAILED", "message": f"Failed to execute command: {str(e)}"}
        )


@app.get("/api/apps/{app_id:path}/compose")
async def get_app_compose_endpoint(app_id: str, user: Dict[str, Any] = Depends(require_admin)):
    if not app_id.startswith("docker:"):
        raise HTTPException(
            status_code=400,
            detail={"code": "NOT_DOCKER", "message": "Docker Compose inspection is only supported for Docker containers."}
        )
    container_name = _docker_container_name(app_id)
    try:
        res = await asyncio.to_thread(docker_actions.get_container_compose_config, container_name)
        return res
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail={"code": "COMPOSE_FAILED", "message": f"Failed to inspect compose: {str(e)}"}
        )


@app.get("/api/apps/{app_id:path}/inspect/reveal-env")
async def reveal_env_endpoint(app_id: str, user: Dict[str, Any] = Depends(require_admin)):
    """Admin-only audit-logged endpoint to reveal unmasked environment variables."""
    await asyncio.to_thread(
        store.log_event,
        "app.reveal_env",
        f"User '{user['username']}' revealed environment variables for {app_id}",
        actor=user.get("username", "admin"),
    )

    if app_id.startswith("custom:"):
        ca = await asyncio.to_thread(store.get_custom_app, app_id.replace("custom:", ""))
        if not ca:
            raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Custom app not found"})
        return {"env": ca.get("env", {})}
    elif app_id.startswith("docker:"):
        c_name = _docker_container_name(app_id)
        insp = await asyncio.to_thread(docker_actions.inspect_container, c_name, False)
        # Docker env is a list of "K=V" strings; the UI expects a dict like custom apps.
        env_dict: Dict[str, str] = {}
        for e in insp.get("env", []):
            if isinstance(e, str) and "=" in e:
                k, v = e.split("=", 1)
                env_dict[k] = v
        return {"env": env_dict}
    
    return {"env": {}}


@app.get("/api/apps/{app_id:path}")
async def get_app_detail(app_id: str, user: Dict[str, Any] = Depends(require_auth)):
    target = await asyncio.to_thread(_find_target_app, app_id)
    if target:
        # Read the last polled snapshot — opening the detail modal must not probe the network.
        latest = await asyncio.to_thread(store.get_latest_health, app_id)
        if latest:
            latest_status = latest.get("status") or ("up" if latest["ok"] else "down")
            latest_code = latest.get("http_code") or 0
            if latest["ok"] and not latest_code:
                latest_code = 200
            health = {
                "status": latest_status,
                "ok": latest["ok"],
                "latency_ms": latest["latency_ms"],
                "code": latest_code,
                "error": latest.get("error") or "",
            }
        else:
            target_health = target.get("health") or "unknown"
            health = {
                "status": target_health,
                "ok": target_health in ("up", "healthy"),
                "latency_ms": 0.0,
                "code": 0,
                "error": "",
            }
        history = await asyncio.to_thread(store.get_health_history, app_id, limit=30)

        # Inspect details if docker non-blocking
        docker_inspect = None
        if target.get("source") == "docker":
            try:
                docker_inspect = await asyncio.to_thread(docker_actions.inspect_container, target.get("container_name", ""))
            except Exception:
                pass

        app_copy = dict(target)
        # Redact/mask environment variables
        is_admin = user.get("role") == "admin"
        if "env" in app_copy and isinstance(app_copy["env"], dict):
            app_copy["env"] = mask_sensitive_env(app_copy["env"])

        if docker_inspect and isinstance(docker_inspect.get("env"), dict) and not is_admin:
            docker_inspect["env"] = mask_sensitive_env(docker_inspect["env"])
        if not is_admin:
            for k in ("start_cmd", "stop_cmd", "update_cmd", "custom_headers", "workdir", "log_file"):
                app_copy.pop(k, None)

        return {
            "app": app_copy,
            "health": health,
            "health_history": history,
            "docker_inspect": docker_inspect,
        }

    raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": f"App '{app_id}' not found"})


@app.patch("/api/apps/{app_id:path}")
async def patch_app(app_id: str, patch: AppPatchModel, user: Dict[str, Any] = Depends(require_admin)):
    if patch.icon is not None:
        raw_icon = patch.icon.strip()
        if raw_icon and not (
            raw_icon.startswith("http://")
            or raw_icon.startswith("https://")
            or raw_icon.startswith("/icons/")
        ):
            raise HTTPException(
                status_code=400,
                detail={"code": "INVALID_ICON_URL", "message": "Icon must be http(s):// URL or /icons/... path."},
            )
    clean_kwargs = {k: v for k, v in patch.model_dump().items() if v is not None}
    updated = await asyncio.to_thread(store.upsert_app_override, app_id, **clean_kwargs)
    if patch.icon is not None or patch.url_override is not None:
        await asyncio.to_thread(
            favicon_module.invalidate_favicon_cache,
            app_id,
            os.path.join(DEFAULT_DATA_DIR, "icons"),
        )
    await refresh_discovery()
    return {"status": "ok", "app": updated}


# 2. Reorder & Bulk actions
@app.post("/api/apps/reorder")
async def reorder_apps_endpoint(data: AppReorderModel, user: Dict[str, Any] = Depends(require_admin)):
    count = await asyncio.to_thread(store.reorder_apps, data.app_ids)
    order_map = {aid: idx for idx, aid in enumerate(data.app_ids)}
    for app_item in _cached_apps:
        if app_item.get("id") in order_map:
            app_item["sort_order"] = order_map[app_item["id"]]
    await refresh_discovery()
    return {"status": "ok", "count": count}


@app.post("/api/apps/bulk")
async def bulk_action(data: BulkActionModel, user: Dict[str, Any] = Depends(require_admin)):
    action = data.action.strip().lower()
    ids = data.ids
    succeeded = []
    failed = []

    if action in ("move", "tag", "pin", "unpin", "hide", "unhide"):
        cat_id = (data.category_id or "").strip()
        tag = (data.tag or "").strip()
        if action == "move" and not cat_id:
            raise HTTPException(
                status_code=400,
                detail={"code": "INVALID_BULK_ACTION", "message": "category_id is required for 'move' action."},
            )
        if action == "tag" and not tag:
            raise HTTPException(
                status_code=400,
                detail={"code": "INVALID_BULK_ACTION", "message": "tag is required for 'tag' action."},
            )
        succeeded = await asyncio.to_thread(
            store.bulk_update_overrides,
            ids,
            action,
            category_id=cat_id or None,
            tag=tag or None,
        )
    elif action in ("start", "stop", "restart"):
        safe_mode = await asyncio.to_thread(store.get_setting, "safe_mode", "true")
        if safe_mode.lower() == "true":
            raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": "Safe mode is active. Mutating actions are locked."})
        for app_id in ids:
            try:
                if app_id.startswith("docker:"):
                    c_name = _docker_container_name(app_id)
                    if action == "start":
                        await asyncio.to_thread(docker_actions.start_container, c_name, store, actor=user.get("username", "admin"))
                    elif action == "stop":
                        await asyncio.to_thread(docker_actions.stop_container, c_name, store, actor=user.get("username", "admin"))
                    elif action == "restart":
                        await asyncio.to_thread(docker_actions.restart_container, c_name, store, actor=user.get("username", "admin"))
                elif app_id.startswith("custom:"):
                    if action == "start":
                        await asyncio.to_thread(process_actions.start_custom_app, app_id, store, actor=user.get("username", "admin"))
                    elif action == "stop":
                        await asyncio.to_thread(process_actions.stop_custom_app, app_id, store, actor=user.get("username", "admin"))
                    elif action == "restart":
                        await asyncio.to_thread(process_actions.restart_custom_app, app_id, store, actor=user.get("username", "admin"))
                else:
                    failed.append({"id": app_id, "error": "Start/stop/restart is not supported for host processes."})
                    continue
                succeeded.append(app_id)
            except HTTPException as he:
                msg = he.detail.get("message") if isinstance(he.detail, dict) else str(he.detail)
                failed.append({"id": app_id, "error": str(msg)})
            except Exception as e:
                logger.warning(f"Error in bulk action for {app_id}: {e}")
                failed.append({"id": app_id, "error": str(e)})
    else:
        raise HTTPException(
            status_code=400,
            detail={"code": "INVALID_BULK_ACTION", "message": f"Unsupported bulk action '{data.action}'."},
        )

    await refresh_discovery()
    return {"status": "ok", "succeeded": succeeded, "failed": failed, "count": len(succeeded)}


# 3. Actions: Start, Stop, Restart
@app.post("/api/apps/{app_id:path}/start")
async def start_app_endpoint(app_id: str, user: Dict[str, Any] = Depends(require_admin)):
    try:
        if app_id.startswith("docker:"):
            c_name = _docker_container_name(app_id)
            res = await asyncio.to_thread(docker_actions.start_container, c_name, store, actor=user.get("username", "admin"))
        elif app_id.startswith("custom:"):
            res = await asyncio.to_thread(process_actions.start_custom_app, app_id, store, actor=user.get("username", "admin"))
        else:
            raise HTTPException(status_code=400, detail={"code": "NOT_SUPPORTED", "message": "Starting unmanaged host processes is not supported."})
        await refresh_discovery()
        return res
    except HTTPException:
        raise
    except PermissionError as pe:
        raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": str(pe)})
    except Exception as e:
        raise HTTPException(status_code=500, detail={"code": "ACTION_FAILED", "message": str(e)})


@app.post("/api/apps/{app_id:path}/stop")
async def stop_app_endpoint(app_id: str, user: Dict[str, Any] = Depends(require_admin)):
    try:
        if app_id.startswith("docker:"):
            c_name = _docker_container_name(app_id)
            res = await asyncio.to_thread(docker_actions.stop_container, c_name, store, actor=user.get("username", "admin"))
        elif app_id.startswith("custom:"):
            res = await asyncio.to_thread(process_actions.stop_custom_app, app_id, store, actor=user.get("username", "admin"))
        elif app_id.startswith("host:"):
            for a in _cached_apps:
                if a["id"] == app_id and a.get("pid"):
                    res = await asyncio.to_thread(process_actions.kill_host_process, a["pid"], store, actor=user.get("username", "admin"))
                    await refresh_discovery()
                    return res
            raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Process not found"})
        else:
            raise HTTPException(status_code=400, detail={"code": "NOT_SUPPORTED", "message": "Stop not supported for this app."})
        await refresh_discovery()
        return res
    except HTTPException:
        raise
    except PermissionError as pe:
        raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": str(pe)})
    except Exception as e:
        raise HTTPException(status_code=500, detail={"code": "ACTION_FAILED", "message": str(e)})


@app.post("/api/apps/{app_id:path}/restart")
async def restart_app_endpoint(app_id: str, user: Dict[str, Any] = Depends(require_admin)):
    try:
        if app_id.startswith("docker:"):
            c_name = _docker_container_name(app_id)
            res = await asyncio.to_thread(docker_actions.restart_container, c_name, store, actor=user.get("username", "admin"))
        elif app_id.startswith("custom:"):
            res = await asyncio.to_thread(process_actions.restart_custom_app, app_id, store, actor=user.get("username", "admin"))
        else:
            raise HTTPException(status_code=400, detail={"code": "NOT_SUPPORTED", "message": "Restart not supported for unmanaged host processes."})
        await refresh_discovery()
        return res
    except HTTPException:
        raise
    except PermissionError as pe:
        raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": str(pe)})
    except Exception as e:
        raise HTTPException(status_code=500, detail={"code": "ACTION_FAILED", "message": str(e)})


# 4. Port checking and Change Port flow
@app.get("/api/ports/check")
async def check_port_endpoint(port: int = Query(..., ge=1, le=65535), bind: str = "0.0.0.0", user: Dict[str, Any] = Depends(require_auth)):
    res = await asyncio.to_thread(check_port_availability, port, bind, store=store)
    return res


@app.get("/api/ports/suggest")
async def suggest_ports_endpoint(start: int = 3000, count: int = Query(5, ge=1, le=100), bind: str = "0.0.0.0", user: Dict[str, Any] = Depends(require_auth)):
    ports = await asyncio.to_thread(suggest_free_ports, start_port=start, count=count, bind_ip=bind, store=store)
    return {"suggested": ports}


@app.post("/api/ports/preflight")
async def preflight_port_collisions_endpoint(data: PreflightModel, user: Dict[str, Any] = Depends(require_admin)):
    """Preflight check Docker Compose YAML or docker run commands for port collisions."""
    try:
        res = await asyncio.to_thread(
            check_preflight_collisions,
            compose_content=data.compose_content,
            command=data.command,
            ports=data.ports,
            store=store,
        )
        return res
    except Exception as e:
        raise HTTPException(status_code=400, detail={"code": "PREFLIGHT_ERROR", "message": str(e)})


@app.get("/api/ports/reservations")
async def list_port_reservations_endpoint(user: Dict[str, Any] = Depends(require_auth)):
    reservations = await asyncio.to_thread(store.get_port_reservations)
    # Check for collisions with active listeners
    active_ports = { (a.get("port"), a.get("proto", "tcp").lower()): a for a in _cached_apps if a.get("port", 0) > 0 }
    for r in reservations:
        key = (r["port"], r.get("proto", "tcp").lower())
        if key in active_ports:
            r["is_colliding"] = True
            r["colliding_app"] = active_ports[key].get("name")
        else:
            r["is_colliding"] = False
            r["colliding_app"] = None
    return {"reservations": reservations}


@app.post("/api/ports/reservations")
async def create_port_reservation_endpoint(data: PortReservationModel, user: Dict[str, Any] = Depends(require_admin)):
    res_data = {
        "port": data.port,
        "proto": data.proto.lower(),
        "name": data.name,
        "service": data.service or "",
        "description": data.description or "",
        "created_by": user.get("username", "admin"),
    }
    def _create_res():
        saved = store.create_port_reservation(res_data)
        store.log_audit_event(user=user.get("username", "admin"), action="create_port_reservation", target=f"Port {data.port}/{data.proto} reserved for '{data.name}'")
        return saved
    return await asyncio.to_thread(_create_res)


@app.delete("/api/ports/reservations/{res_id}")
async def delete_port_reservation_endpoint(res_id: str, user: Dict[str, Any] = Depends(require_admin)):
    existing = await asyncio.to_thread(store.get_port_reservation, res_id)
    if not existing:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Reservation not found"})
    def _delete_res():
        store.delete_port_reservation(res_id)
        store.log_audit_event(user=user.get("username", "admin"), action="delete_port_reservation", target=f"Reservation {res_id} (Port {existing.get('port')}) deleted")
    await asyncio.to_thread(_delete_res)
    return {"status": "success", "message": f"Reservation '{existing.get('name')}' deleted"}


@app.post("/api/apps/{app_id:path}/port")
async def change_port_endpoint(
    app_id: str,
    data: PortChangeModel,
    apply: bool = False,
    rollback: bool = False,
    user: Dict[str, Any] = Depends(require_admin)
):
    if rollback:
        try:
            if app_id.startswith("docker:"):
                res = await asyncio.to_thread(docker_actions.rollback_port_change_docker, app_id, store, actor=user.get("username", "admin"))
                await refresh_discovery()
                return res
            else:
                raise HTTPException(status_code=400, detail={"code": "NOT_SUPPORTED", "message": "Rollback is only supported for Docker containers"})
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=500, detail={"code": "ROLLBACK_FAILED", "message": str(e)})

    # Plan
    plan_res = await asyncio.to_thread(plan_port_change, app_id, data.host_port, data.bind, store)
    if not plan_res["valid"]:
        raise HTTPException(status_code=400, detail={"code": "INVALID_PLAN", "message": plan_res["error"]})

    if not apply:
        return {"plan": plan_res["plan"]}

    # Execute
    safe_mode = await asyncio.to_thread(store.get_setting, "safe_mode", "true")
    if safe_mode.lower() == "true":
        raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": "Safe mode is active. Port mutation is locked."})

    plan = plan_res["plan"]
    if plan["type"] == "docker":
        try:
            res = await asyncio.to_thread(
                docker_actions.apply_port_change_docker,
                plan["container_name"],
                data.host_port,
                plan["target_container_port"],
                data.bind,
                store,
                actor=user.get("username", "admin"),
            )
            await refresh_discovery()
            return res
        except Exception as e:
            raise HTTPException(status_code=500, detail={"code": "APPLY_FAILED", "message": str(e)})
    elif plan["type"] == "custom":
        clean_id = app_id[len("custom:"):] if app_id.startswith("custom:") else app_id
        existing = await asyncio.to_thread(store.get_custom_app, clean_id) or {}
        old_name = existing.get("name") or plan["name"]
        old_host = existing.get("host") or "localhost"
        old_port = existing.get("port")
        explicit_bind = (data.bind or "").strip() if "bind" in data.model_fields_set else ""
        new_host = explicit_bind or old_host
        kwargs = {
            "health_path": existing.get("health_path", "/health"),
            "health_interval": existing.get("health_interval", 30),
            "start_cmd": existing.get("start_cmd"),
            "stop_cmd": existing.get("stop_cmd"),
            "workdir": existing.get("workdir"),
            "log_file": existing.get("log_file"),
            "start_on_boot": existing.get("start_on_boot", False),
            "env": existing.get("env", {}),
            "update_cmd": existing.get("update_cmd"),
            "expected_status": existing.get("expected_status", "200,204,301,302"),
            "custom_headers": existing.get("custom_headers", {}),
        }
        await asyncio.to_thread(
            store.upsert_custom_app,
            clean_id,
            old_name,
            new_host,
            data.host_port,
            **kwargs,
        )
        if existing.get("start_cmd"):
            try:
                await asyncio.to_thread(process_actions.restart_custom_app, app_id, store, actor=user.get("username", "admin"))
            except Exception as e:
                if existing and old_port is not None:
                    try:
                        await asyncio.to_thread(store.upsert_custom_app, clean_id, old_name, old_host, old_port, **kwargs)
                    except Exception as rb_err:
                        logger.error(f"Failed to roll back custom app {clean_id} port/bind after restart failure: {rb_err}")
                raise HTTPException(
                    status_code=500,
                    detail={"code": "RESTART_FAILED", "message": f"Restart failed, port change rolled back: {e}"},
                )
        await refresh_discovery()
        return {"status": "updated", "new_port": data.host_port, "bind": new_host}
    else:
        raise HTTPException(status_code=400, detail={"code": "NOT_SUPPORTED", "message": "Unsupported app type for port change"})


@app.post("/api/apps/{app_id:path}/ports-multi")
async def change_multi_ports_endpoint(
    app_id: str,
    data: MultiPortChangeModel,
    user: Dict[str, Any] = Depends(require_admin)
):
    if not app_id.startswith("docker:"):
        raise HTTPException(status_code=400, detail={"code": "NOT_SUPPORTED", "message": "Multi-port remapping is only supported for Docker containers"})

    container_name = _docker_container_name(app_id)

    safe_mode = await asyncio.to_thread(store.get_setting, "safe_mode", "true")
    if safe_mode.lower() == "true":
        raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": "Safe mode is ON. Unlock safe mode to change ports."})

    # Same availability preflight as the single-port path. Ports already owned
    # by this container are not conflicts.
    def _check_multi_port_conflicts() -> List[Dict[str, Any]]:
        owned_ports = set()
        try:
            c = get_docker_client().containers.get(container_name)
            for maps in (c.attrs.get("HostConfig", {}).get("PortBindings") or {}).values():
                for entry in maps or []:
                    try:
                        owned_ports.add(int(entry.get("HostPort", 0)))
                    except (ValueError, TypeError):
                        pass
        except Exception:
            pass
        found_conflicts = []
        for m in data.mappings:
            try:
                port = int(m.host_port)
            except (ValueError, TypeError):
                continue
            if port in owned_ports:
                continue
            bind_addr = m.bind or "0.0.0.0"
            try:
                avail = check_port_availability(port, bind_addr, store=store)
            except TypeError:
                avail = check_port_availability(port, bind_addr)
            if not avail.get("free", False):
                found_conflicts.append({"port": port, "reason": avail.get("used_by", "")})
        return found_conflicts

    conflicts = await asyncio.to_thread(_check_multi_port_conflicts)
    if conflicts:
        raise HTTPException(
            status_code=409,
            detail={"code": "PORT_CONFLICT", "message": "Requested ports are not available.", "conflicts": conflicts}
        )

    mappings_dicts = [m.model_dump() for m in data.mappings]
    try:
        res = await asyncio.to_thread(docker_actions.apply_multi_port_change_docker, container_name, mappings_dicts, store, actor=user.get("username", "admin"))
        await refresh_discovery()
        return res
    except PermissionError as e:
        raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": str(e)})
    except ValueError as e:
        raise HTTPException(status_code=400, detail={"code": "PORT_CONFLICT", "message": str(e)})
    except Exception as e:
        raise HTTPException(status_code=500, detail={"code": "RECREATION_FAILED", "message": str(e)})


# 5. Image updates
@app.post("/api/apps/{app_id:path}/update/check")
async def check_update_endpoint(app_id: str, user: Dict[str, Any] = Depends(require_auth)):
    image_tag = ""
    for a in _cached_apps:
        if a["id"] == app_id:
            image_tag = a.get("image", "")
            break
    if not image_tag:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Container image not found"})
    return await asyncio.to_thread(docker_actions.check_image_update, image_tag)


@app.post("/api/apps/{app_id:path}/update/apply")
async def apply_update_endpoint(app_id: str, user: Dict[str, Any] = Depends(require_admin)):
    safe_mode = await asyncio.to_thread(store.get_setting, "safe_mode", "true")
    if safe_mode.lower() == "true":
        raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": "Safe mode is active. Mutating actions are locked."})
    if not app_id.startswith("docker:"):
        raise HTTPException(status_code=400, detail={"code": "NOT_DOCKER", "message": "Image updates are only supported for Docker containers."})
    c_name = _docker_container_name(app_id)
    client = await asyncio.to_thread(get_docker_client)
    if not client:
        raise HTTPException(status_code=503, detail={"code": "DOCKER_UNAVAILABLE", "message": "Docker is not available on this host."})
    try:
        res = await asyncio.to_thread(docker_actions.apply_image_update, c_name, store, actor=user.get("username", "admin"))
        if isinstance(res, dict) and res.get("status") == "error":
            raise HTTPException(status_code=500, detail={"code": "UPDATE_FAILED", "message": res.get("message", "Image update failed.")})
        await refresh_discovery()
        return res
    except HTTPException:
        raise
    except RuntimeError as e:
        msg = str(e)
        if "not available" in msg.lower():
            raise HTTPException(status_code=503, detail={"code": "DOCKER_UNAVAILABLE", "message": msg})
        raise HTTPException(status_code=500, detail={"code": "UPDATE_FAILED", "message": msg})
    except Exception as e:
        raise HTTPException(status_code=500, detail={"code": "UPDATE_FAILED", "message": str(e)})


@app.post("/api/apps/{app_id:path}/update/custom")
async def update_custom_app_endpoint(app_id: str, user: Dict[str, Any] = Depends(require_admin)):
    safe_mode = await asyncio.to_thread(store.get_setting, "safe_mode", "true")
    if safe_mode.lower() == "true":
        raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": "Safe mode is active. Mutating actions are locked."})
    if not app_id.startswith("custom:"):
        raise HTTPException(status_code=400, detail={"code": "NOT_CUSTOM", "message": "Custom update is only supported for custom apps."})
    try:
        return await asyncio.to_thread(process_actions.run_custom_update, app_id, store, user.get("username", "admin"))
    except ValueError as e:
        raise HTTPException(status_code=400, detail={"code": "UPDATE_FAILED", "message": str(e)})
    except Exception as e:
        raise HTTPException(status_code=500, detail={"code": "UPDATE_FAILED", "message": str(e)})


# 5b. Docker System Hygiene & Storage endpoints
@app.get("/api/docker/system")
async def get_docker_system_endpoint(user: Dict[str, Any] = Depends(require_auth)):
    try:
        return await asyncio.to_thread(docker_actions.get_docker_system_df, store)
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail={"code": "DOCKER_UNAVAILABLE", "message": str(e)})


@app.get("/api/docker/images")
async def get_docker_images_endpoint(user: Dict[str, Any] = Depends(require_auth)):
    return await asyncio.to_thread(docker_actions.list_docker_images, store)


@app.get("/api/docker/volumes")
async def get_docker_volumes_endpoint(user: Dict[str, Any] = Depends(require_auth)):
    return await asyncio.to_thread(docker_actions.list_docker_volumes, store)


@app.post("/api/docker/prune")
async def prune_docker_endpoint(user: Dict[str, Any] = Depends(require_admin)):
    try:
        return await asyncio.to_thread(docker_actions.prune_docker_system, store, actor=user.get("username", "admin"))
    except PermissionError as e:
        raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": str(e)})
    except Exception as e:
        raise HTTPException(status_code=500, detail={"code": "PRUNE_FAILED", "message": str(e)})


@app.post("/api/docker/compose/{project:path}/action")
async def execute_compose_action_endpoint(
    project: str,
    data: ComposeActionModel,
    user: Dict[str, Any] = Depends(require_admin)
):
    try:
        return await asyncio.to_thread(docker_actions.manage_compose_stack, project, data.action, store, actor=user.get("username", "admin"))
    except PermissionError as e:
        raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": str(e)})
    except ValueError as e:
        raise HTTPException(status_code=400, detail={"code": "INVALID_ACTION", "message": str(e)})
    except Exception as e:
        raise HTTPException(status_code=500, detail={"code": "STACK_ACTION_FAILED", "message": str(e)})


# Compose Stacks Management
def _container_labels(c: Any) -> Dict[str, str]:
    labels = getattr(c, "labels", None)
    if isinstance(labels, dict):
        return labels
    attrs = getattr(c, "attrs", None) or {}
    return ((attrs.get("Config") or {}).get("Labels") or {})


def _summarize_compose_project(containers: List[Any]) -> Dict[str, Any]:
    running_count = 0
    ports_list: List[int] = []
    working_dir = ""
    config_file = ""
    for c in containers:
        if str(getattr(c, "status", "")).lower() == "running":
            running_count += 1
        labels = _container_labels(c)
        if not working_dir:
            working_dir = labels.get("com.docker.compose.project.working_dir", "") or ""
        if not config_file:
            config_file = labels.get("com.docker.compose.project.config_files", "") or ""
        attrs = getattr(c, "attrs", None) or {}
        ports_dict = (attrs.get("NetworkSettings") or {}).get("Ports") or {}
        if not ports_dict or not any(ports_dict.values()):
            ports_dict = (attrs.get("HostConfig") or {}).get("PortBindings") or {}
        for maps in ports_dict.values():
            if not maps:
                continue
            for m in maps:
                hp = m.get("HostPort")
                try:
                    hp_int = int(hp)
                except (ValueError, TypeError):
                    continue
                if hp_int > 0 and hp_int not in ports_list:
                    ports_list.append(hp_int)
    return {
        "containers_running": running_count,
        "ports": sorted(ports_list),
        "status": "running" if running_count > 0 else "stopped",
        "working_dir": working_dir,
        "config_file": config_file,
    }


def _collect_compose_projects(client: Any) -> Dict[str, List[Any]]:
    by_project: Dict[str, List[Any]] = {}
    if not client:
        return by_project
    try:
        for c in client.containers.list(all=True):
            proj = _container_labels(c).get("com.docker.compose.project")
            if proj:
                by_project.setdefault(proj, []).append(c)
    except Exception:
        pass
    return by_project


def _build_discovered_stack_entry(name: str, containers: List[Any]) -> Dict[str, Any]:
    summary = _summarize_compose_project(containers)
    return {
        "name": name,
        "compose_yaml": "",
        "status": summary["status"],
        "containers_running": summary["containers_running"],
        "ports": summary["ports"],
        "created_at": 0,
        "updated_at": 0,
        "compose_source": "discovered",
        "source": "discovered",
        "working_dir": summary["working_dir"],
        "config_file": summary["config_file"],
    }


@app.get("/api/stacks")
async def list_compose_stacks_endpoint(user: Dict[str, Any] = Depends(require_auth)):
    stacks = await asyncio.to_thread(store.get_compose_stacks)
    client = await asyncio.to_thread(get_docker_client)
    by_project = await asyncio.to_thread(_collect_compose_projects, client) if client else {}

    seen_names = set()
    for s in stacks:
        seen_names.add(s["name"])
        summary = _summarize_compose_project(by_project.get(s["name"], []))
        s["containers_running"] = summary["containers_running"]
        s["ports"] = summary["ports"]
        s["status"] = summary["status"]
        if summary["working_dir"]:
            s["working_dir"] = summary["working_dir"]
        if summary["config_file"]:
            s["config_file"] = summary["config_file"]
        s["compose_source"] = "portly"
        s["source"] = "portly"

    for proj in sorted(by_project.keys()):
        if proj in seen_names:
            continue
        stacks.append(_build_discovered_stack_entry(proj, by_project[proj]))
    return {"stacks": stacks}


_STACK_NAME_RE = re.compile(r"^[A-Za-z0-9_-]+$")


def _require_valid_stack_name(name: str):
    if not name or not _STACK_NAME_RE.fullmatch(name):
        raise HTTPException(
            status_code=400,
            detail={"code": "INVALID_STACK_NAME", "message": "Stack name may only contain letters, digits, '-' and '_'."}
        )


@app.get("/api/stacks/{name}")
async def get_compose_stack_endpoint(name: str, user: Dict[str, Any] = Depends(require_auth)):
    _require_valid_stack_name(name)
    stack = await asyncio.to_thread(store.get_compose_stack, name)
    if stack:
        stack["compose_source"] = "portly"
        stack["source"] = "portly"
        return stack
    client = await asyncio.to_thread(get_docker_client)
    if client:
        by_project = await asyncio.to_thread(_collect_compose_projects, client)
        if name in by_project:
            return _build_discovered_stack_entry(name, by_project[name])
    raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": f"Stack '{name}' not found"})


@app.post("/api/stacks")
async def save_compose_stack_endpoint(data: ComposeStackModel, user: Dict[str, Any] = Depends(require_admin)):
    _require_valid_stack_name(data.name)
    preflight = await asyncio.to_thread(check_preflight_collisions, compose_content=data.compose_yaml, store=store)
    if preflight.get("has_conflicts") and not data.force:
        return JSONResponse(
            status_code=409,
            content={
                "code": "PORT_COLLISION",
                "message": f"Stack has {len(preflight.get('collisions', []))} port collision(s)",
                "preflight": preflight,
            }
        )
    def _save_stack():
        saved_row = store.save_compose_stack(data.name, data.compose_yaml)
        store.log_audit_event(user=user.get("username", "admin"), action="save_compose_stack", target=f"Stack '{data.name}' saved")
        return saved_row
    saved = await asyncio.to_thread(_save_stack)
    return {"status": "saved", "stack": saved, "preflight": preflight}


@app.delete("/api/stacks/{name}")
async def delete_compose_stack_endpoint(name: str, user: Dict[str, Any] = Depends(require_admin)):
    _require_valid_stack_name(name)
    stack = await asyncio.to_thread(store.get_compose_stack, name)
    if not stack:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": f"Stack '{name}' not found"})
    client = await asyncio.to_thread(get_docker_client)
    if client:
        try:
            conts = await asyncio.to_thread(
                client.containers.list,
                filters={"label": f"com.docker.compose.project={name}"}
            )
            if conts:
                raise HTTPException(status_code=400, detail={"code": "STACK_RUNNING", "message": f"Stack '{name}' is running. Stop it before deleting."})
        except HTTPException:
            raise
        except Exception:
            pass
    def _delete_stack():
        store.delete_compose_stack(name)
        store.log_audit_event(user=user.get("username", "admin"), action="delete_compose_stack", target=f"Stack '{name}' deleted")
    await asyncio.to_thread(_delete_stack)
    return {"status": "deleted", "message": f"Stack '{name}' removed"}


@app.post("/api/stacks/{name}/action")
async def execute_stack_action_endpoint(name: str, data: StackActionModel, user: Dict[str, Any] = Depends(require_admin)):
    _require_valid_stack_name(name)
    action = data.action.lower().strip()
    if action not in ("up", "down", "stop", "restart"):
        raise HTTPException(status_code=400, detail={"code": "INVALID_ACTION", "message": f"Unsupported stack action: {data.action}"})

    stack = await asyncio.to_thread(store.get_compose_stack, name)
    client = await asyncio.to_thread(get_docker_client)
    is_discovered = False
    if not stack:
        if client:
            by_project = await asyncio.to_thread(_collect_compose_projects, client)
            is_discovered = name in by_project
        if not is_discovered:
            raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": f"Stack '{name}' not found"})

    safe_mode = await asyncio.to_thread(store.get_setting, "safe_mode", "true")
    if safe_mode.lower() == "true":
        raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": "Safe mode is ON. Unlock safe mode to execute stack actions."})

    if not client:
        raise HTTPException(status_code=503, detail={"code": "DOCKER_UNAVAILABLE", "message": "Docker is not available on this host."})

    actor = user.get("username", "admin")
    try:
        if stack:
            res = await asyncio.to_thread(
                docker_actions.execute_stack_file_action, name, stack["compose_yaml"], action,
                data_dir=os.path.dirname(store.db_path),
            )
        else:
            compose_act = "start" if action == "up" else action
            res = await asyncio.to_thread(docker_actions.manage_compose_stack, name, compose_act, store, actor=actor)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": str(e)})
    except ValueError as e:
        raise HTTPException(status_code=400, detail={"code": "INVALID_ACTION", "message": str(e)})
    except RuntimeError as e:
        msg = str(e)
        if "not available" in msg.lower():
            raise HTTPException(status_code=503, detail={"code": "DOCKER_UNAVAILABLE", "message": msg})
        raise HTTPException(status_code=500, detail={"code": "STACK_ACTION_FAILED", "message": msg})
    except Exception as e:
        raise HTTPException(status_code=500, detail={"code": "STACK_ACTION_FAILED", "message": str(e)})

    await asyncio.to_thread(
        store.log_audit_event,
        user=actor,
        action="stack_action",
        target=f"Stack '{name}' action '{action}': {res.get('status')}",
    )
    status_val = str(res.get("status", "")).lower()
    if status_val in ("error", "failed"):
        msg = res.get("message") or f"Stack '{name}' {action} failed"
        if "not found in path" in msg.lower() or "not available" in msg.lower():
            raise HTTPException(status_code=503, detail={"code": "DOCKER_UNAVAILABLE", "message": msg, "output": res.get("output", "")})
        raise HTTPException(status_code=500, detail={"code": "STACK_ACTION_FAILED", "message": msg, "output": res.get("output", "")})

    await refresh_discovery()
    return res


@app.post("/api/docker/containers/deploy")
async def deploy_container_endpoint(
    data: DeployContainerModel,
    user: Dict[str, Any] = Depends(require_admin)
):
    try:
        res = await asyncio.to_thread(
            docker_actions.deploy_container,
            image=data.image,
            name=data.name,
            ports=data.ports,
            env=data.env,
            volumes=data.volumes,
            restart_policy=data.restart_policy,
            store=store,
            actor=user.get("username", "admin"),
        )
        await refresh_discovery()
        return res
    except PermissionError as e:
        raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": str(e)})
    except ValueError as e:
        raise HTTPException(status_code=400, detail={"code": "DEPLOY_ERROR", "message": str(e)})
    except Exception as e:
        raise HTTPException(status_code=500, detail={"code": "DEPLOY_FAILED", "message": str(e)})


# 6. Custom apps CRUD
@app.get("/api/custom-apps")
async def list_custom_apps(user: Dict[str, Any] = Depends(require_auth)):
    apps = await asyncio.to_thread(store.get_custom_apps)
    is_admin = user.get("role") == "admin"
    # Mask env variables; execution config is admin-only
    safe_apps = []
    for ca in apps:
        ca_copy = dict(ca)
        if "env" in ca_copy and isinstance(ca_copy["env"], dict):
            ca_copy["env"] = mask_sensitive_env(ca_copy["env"])
        if not is_admin:
            for k in ("start_cmd", "stop_cmd", "update_cmd", "custom_headers", "workdir", "log_file"):
                ca_copy.pop(k, None)
        safe_apps.append(ca_copy)
    return safe_apps


@app.post("/api/custom-apps")
async def create_or_update_custom_app(data: CustomAppModel, user: Dict[str, Any] = Depends(require_admin)):
    if data.log_file and not process_actions._is_safe_log_path(data.log_file, workdir=data.workdir):
        raise HTTPException(
            status_code=400,
            detail={"code": "INVALID_LOG_PATH", "message": f"Log file path '{data.log_file}' is not permitted."}
        )
    raw_id = (data.id or "").strip()
    if raw_id.startswith("custom:"):
        raw_id = raw_id[len("custom:"):]
    app_id = raw_id or f"custom_{int(time.time()*1000)}"
    host = (data.host or "").strip() or "localhost"
    def _save_custom():
        store.log_audit_event(user=user.get("username", "admin"), action="custom_app_save", target=app_id)
        saved = store.upsert_custom_app(
            app_id,
            data.name,
            host,
            data.port,
            health_path=data.health_path,
            health_interval=data.health_interval,
            start_cmd=data.start_cmd,
            stop_cmd=data.stop_cmd,
            workdir=data.workdir,
            log_file=data.log_file,
            start_on_boot=data.start_on_boot,
            env=data.env,
            update_cmd=data.update_cmd,
            expected_status=data.expected_status,
            custom_headers=data.custom_headers,
        )
        safe_mode = store.get_setting("safe_mode", "true")
        return saved, safe_mode
    res, safe_mode = await asyncio.to_thread(_save_custom)
    # Interactive creates respect Safe Mode; only lifespan boot auto-start bypasses it.
    if data.start_on_boot and data.start_cmd and safe_mode.lower() != "true":
        try:
            await asyncio.to_thread(process_actions.start_custom_app, f"custom:{app_id}", store, actor=user.get("username", "admin"))
        except Exception:
            pass
    await refresh_discovery()
    res_copy = dict(res)
    if isinstance(res_copy.get("env"), dict):
        res_copy["env"] = mask_sensitive_env(res_copy["env"])
    return res_copy


@app.delete("/api/custom-apps/{app_id:path}")
async def delete_custom_app_endpoint(app_id: str, user: Dict[str, Any] = Depends(require_admin)):
    clean_id = app_id.replace("custom:", "")
    try:
        await asyncio.to_thread(process_actions.stop_custom_app, f"custom:{clean_id}", store, actor=user.get("username", "admin"))
    except PermissionError as pe:
        raise HTTPException(status_code=403, detail={"code": "SAFE_MODE", "message": str(pe)})
    except Exception:
        logger.warning(f"Failed to stop custom app {clean_id} during deletion", exc_info=True)
    def _del_custom():
        store.delete_custom_app(clean_id)
        store.log_audit_event(user=user.get("username", "admin"), action="custom_app_delete", target=clean_id)
    await asyncio.to_thread(_del_custom)
    await refresh_discovery()
    return {"status": "deleted", "id": clean_id}


# 7. Stats, System & Events
@app.get("/api/stats")
async def get_stats_endpoint(user: Dict[str, Any] = Depends(require_auth)):
    docker_running = sum(1 for a in _cached_apps if a.get("source") == "docker" and a.get("status") == "up")
    return await asyncio.to_thread(
        get_current_stats,
        containers_running=docker_running,
        listening_count=len(_cached_apps),
        conflict_count=len(_cached_conflicts),
    )


@app.get("/api/stats/history")
async def get_stats_history_endpoint(
    hours: int = Query(24, ge=1, le=720),
    user: Dict[str, Any] = Depends(require_auth),
):
    def _read():
        try:
            retention_days = max(1, min(365, int(store.get_setting("telemetry_retention_days", "30"))))
        except (ValueError, TypeError):
            retention_days = 30
        return {
            "hours": hours,
            "retention_days": retention_days,
            "samples": store.get_telemetry_history(hours=hours),
        }

    return await asyncio.to_thread(_read)


@app.get("/api/metrics")
async def prometheus_metrics_endpoint(
    request: Request,
    token: Optional[str] = Query(None),
    authorization: Optional[str] = Header(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user),
):
    """
    Prometheus exposition metrics endpoint:
    Accepts:
    1. Logged in user session cookie or standard Bearer token
    2. Explicit query param ?token=<metrics_token> or Bearer <metrics_token> matching settings or env
    3. Loopback convenience in desktop mode with no users
    """
    authenticated = False
    
    # Check metrics scrape token
    configured_token = os.getenv("PORTLY_METRICS_TOKEN") or await asyncio.to_thread(store.get_setting, "metrics_token", "")
    if configured_token:
        # Prefer the Authorization header; ?token= is kept for scrapers that
        # cannot set headers, but query strings can leak into request logs.
        if authorization and authorization.startswith("Bearer "):
            bearer = authorization.split(" ", 1)[1]
            if hmac.compare_digest(bearer, configured_token):
                authenticated = True
        elif token and hmac.compare_digest(token, configured_token):
            authenticated = True

    if not authenticated and current_user and current_user.get("role") != "setup":
        authenticated = True

    if not authenticated:
        raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Valid metrics token or session required"})

    docker_running = sum(1 for a in _cached_apps if a.get("source") == "docker" and a.get("status") == "up")
    docker_stopped = sum(1 for a in _cached_apps if a.get("source") == "docker" and a.get("status") == "down")
    tcp_listeners = sum(1 for a in _cached_apps if a.get("proto", "tcp").lower() == "tcp")
    udp_listeners = sum(1 for a in _cached_apps if a.get("proto", "tcp").lower() == "udp")
    conflicts_count = len(_cached_conflicts)
    def _read_metrics_inputs():
        res_cnt = len(store.get_port_reservations())
        cur_stats = get_current_stats(containers_running=docker_running, listening_count=len(_cached_apps), conflict_count=conflicts_count)
        return res_cnt, cur_stats
    reservations_count, stats = await asyncio.to_thread(_read_metrics_inputs)
    cpu_percent = stats.get("cpu", {}).get("percent", 0.0)
    ram_mb = stats.get("memory", {}).get("used_mb", 0.0)
    ram_total_mb = stats.get("memory", {}).get("total_mb", 0.0)
    disk_percent = stats.get("disk", {}).get("percent", 0.0)
    net_rx_rate = stats.get("network", {}).get("rx_rate", 0.0)
    net_tx_rate = stats.get("network", {}).get("tx_rate", 0.0)

    lines = [
        "# HELP portly_active_listeners_total Number of listening ports detected by protocol",
        "# TYPE portly_active_listeners_total gauge",
        f'portly_active_listeners_total{{proto="tcp"}} {tcp_listeners}',
        f'portly_active_listeners_total{{proto="udp"}} {udp_listeners}',
        "",
        "# HELP portly_containers_total Total Docker containers discovered by status",
        "# TYPE portly_containers_total gauge",
        f'portly_containers_total{{status="up"}} {docker_running}',
        f'portly_containers_total{{status="down"}} {docker_stopped}',
        "",
        "# HELP portly_port_conflicts_total Total number of detected port collisions",
        "# TYPE portly_port_conflicts_total gauge",
        f'portly_port_conflicts_total {conflicts_count}',
        "",
        "# HELP portly_port_reservations_total Total number of active port reservations",
        "# TYPE portly_port_reservations_total gauge",
        f'portly_port_reservations_total {reservations_count}',
        "",
        "# HELP portly_host_cpu_percent Host CPU utilization percent",
        "# TYPE portly_host_cpu_percent gauge",
        f'portly_host_cpu_percent {cpu_percent}',
        "",
        "# HELP portly_host_memory_bytes Host memory utilization in bytes",
        "# TYPE portly_host_memory_bytes gauge",
        f'portly_host_memory_bytes{{type="used"}} {int(ram_mb * 1024 * 1024)}',
        f'portly_host_memory_bytes{{type="total"}} {int(ram_total_mb * 1024 * 1024)}',
        "",
        "# HELP portly_host_disk_percent Host primary disk utilization percent",
        "# TYPE portly_host_disk_percent gauge",
        f'portly_host_disk_percent {disk_percent}',
        "",
        "# HELP portly_host_network_bytes_per_sec Host network rate in bytes per second",
        "# TYPE portly_host_network_bytes_per_sec gauge",
        f'portly_host_network_bytes_per_sec{{direction="rx"}} {net_rx_rate}',
        f'portly_host_network_bytes_per_sec{{direction="tx"}} {net_tx_rate}',
        "",
        "# HELP portly_up Process uptime status",
        "# TYPE portly_up gauge",
        "portly_up 1",
    ]
    content = "\n".join(lines) + "\n"
    return Response(content=content, media_type="text/plain; version=0.0.4; charset=utf-8")


@app.get("/api/system")
async def get_system_endpoint(user: Dict[str, Any] = Depends(require_auth)):
    data = await asyncio.to_thread(get_detailed_system_stats)
    data["untrusted_proxy_detected"] = _untrusted_forwarded_for_seen
    return data


@app.get("/api/events")
async def get_events_endpoint(limit: int = Query(100, ge=1, le=1000), user: Dict[str, Any] = Depends(require_auth)):
    events = await asyncio.to_thread(store.get_events, limit=limit)
    if user.get("role") != "admin":
        for e in events:
            if isinstance(e.get("message"), str):
                e["message"] = e["message"].split(" | command:")[0]
                e["message"] = re.sub(r"Executed '.*?' in", "Executed '[redacted]' in", e["message"])
    return events


# 8. Categories & Rules & Views
@app.get("/api/categories")
async def get_categories_endpoint(user: Dict[str, Any] = Depends(require_auth)):
    cats = await asyncio.to_thread(store.get_categories)
    counts = {}
    for a in _cached_apps:
        if a.get("hidden"):
            continue
        cid = a.get("category_id", "uncategorized")
        counts[cid] = counts.get(cid, 0) + 1
    for c in cats:
        c["count"] = counts.get(c["id"], 0)
    return cats


@app.post("/api/categories")
async def save_category_endpoint(data: CategoryModel, user: Dict[str, Any] = Depends(require_admin)):
    res = await asyncio.to_thread(store.upsert_category, data.id, data.name, data.color, data.mode, data.sort_order)
    await refresh_discovery()
    return res


@app.delete("/api/categories/{cat_id}")
async def delete_category_endpoint(cat_id: str, user: Dict[str, Any] = Depends(require_admin)):
    try:
        await asyncio.to_thread(store.delete_category, cat_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail={"code": "INVALID_CATEGORY", "message": str(e)})
    await refresh_discovery()
    return {"status": "deleted", "id": cat_id}


@app.get("/api/rules")
async def get_rules_endpoint(user: Dict[str, Any] = Depends(require_auth)):
    return await asyncio.to_thread(store.get_rules)


@app.post("/api/rules")
async def save_rule_endpoint(data: RuleModel, user: Dict[str, Any] = Depends(require_admin)):
    rule_id = data.id or f"r_{int(time.time()*1000)}"
    res = await asyncio.to_thread(store.add_rule, rule_id, data.category_id, data.field, data.operator, data.value, data.priority)
    await refresh_discovery()
    return res


@app.delete("/api/rules/{rule_id}")
async def delete_rule_endpoint(rule_id: str, user: Dict[str, Any] = Depends(require_admin)):
    await asyncio.to_thread(store.delete_rule, rule_id)
    await refresh_discovery()
    return {"status": "deleted", "id": rule_id}


@app.get("/api/views")
async def get_views_endpoint(user: Dict[str, Any] = Depends(require_auth)):
    return await asyncio.to_thread(store.get_views)


@app.post("/api/views")
async def save_view_endpoint(data: ViewModel, user: Dict[str, Any] = Depends(require_admin)):
    return await asyncio.to_thread(store.save_view, data.id, data.name, data.filters, data.sort, data.group_by, data.view_type, data.columns)


@app.delete("/api/views/{view_id}")
async def delete_view_endpoint(view_id: str, user: Dict[str, Any] = Depends(require_admin)):
    await asyncio.to_thread(store.delete_view, view_id)
    return {"status": "deleted", "id": view_id}


# 9. Settings
ALLOWED_SETTINGS_KEYS = {
    "refresh_interval", "auto_refresh", "safe_mode", "auto_relock_seconds",
    "public_host", "webhook_url", "webhook_type", "webhook_events", "webhook_enabled",
    "theme", "layout", "default_view", "accent", "density", "notify_new_ports",
    "show_system_ports", "system_ports_extra", "kiosk_auto_cycle",
    "telemetry_retention_days",
    "smtp_enabled", "smtp_host", "smtp_port", "smtp_user", "smtp_password",
    "smtp_from", "smtp_to", "smtp_tls",
    "quiet_hours_enabled", "quiet_hours_start", "quiet_hours_end",
    "alerts_muted_apps",
}

BOOL_SETTINGS_KEYS = {
    "auto_refresh", "safe_mode", "webhook_enabled", "notify_new_ports",
    "show_system_ports", "kiosk_auto_cycle",
    "smtp_enabled", "smtp_tls", "quiet_hours_enabled",
}

VALID_THEMES = {
    "light", "dark", "oled", "midnight", "nord",
    "dracula", "solarized", "rose", "forest", "sunset", "system",
}

VALID_LAYOUTS = {"a", "b", "c", "d", "e", "f"}


def _normalize_bool(value: Any) -> str:
    s = str(value).strip().lower()
    if s in ("true", "1", "yes", "on"):
        return "true"
    if s in ("false", "0", "no", "off"):
        return "false"
    raise ValueError("must be 'true' or 'false'.")


def _normalize_settings(raw: Dict[str, Any]) -> Dict[str, str]:
    """Validate and canonicalize settings values; raises ValueError on bad input."""
    out: Dict[str, str] = {}
    for k, v in raw.items():
        if k not in ALLOWED_SETTINGS_KEYS:
            raise ValueError(f"Setting '{k}' is not recognized.")
        if k in BOOL_SETTINGS_KEYS:
            out[k] = _normalize_bool(v)
        elif k == "refresh_interval":
            if isinstance(v, bool):
                raise ValueError("refresh_interval must be a number between 1 and 300.")
            try:
                val = float(v)
                if not (1.0 <= val <= 300.0):
                    raise ValueError
            except (ValueError, TypeError):
                raise ValueError("refresh_interval must be a number between 1 and 300.")
            out[k] = str(int(val)) if val == int(val) else str(val)
        elif k == "webhook_events":
            if isinstance(v, list):
                out[k] = ",".join(str(x).strip() for x in v if str(x).strip())
            else:
                out[k] = str(v)
        elif k == "auto_relock_seconds":
            try:
                val = int(v)
                if not (0 <= val <= 86400):
                    raise ValueError
            except (ValueError, TypeError):
                raise ValueError("auto_relock_seconds must be between 0 and 86400.")
            out[k] = str(val)
        elif k == "telemetry_retention_days":
            try:
                val = int(v)
                if not (1 <= val <= 365):
                    raise ValueError
            except (ValueError, TypeError):
                raise ValueError("telemetry_retention_days must be between 1 and 365.")
            out[k] = str(val)
        elif k == "smtp_port":
            try:
                val = int(v)
                if not (1 <= val <= 65535):
                    raise ValueError
            except (ValueError, TypeError):
                raise ValueError("smtp_port must be between 1 and 65535.")
            out[k] = str(val)
        elif k in ("quiet_hours_start", "quiet_hours_end"):
            s = str(v).strip()
            if not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", s):
                raise ValueError(f"{k} must be in HH:MM (24-hour) format.")
            out[k] = s
        elif k == "alerts_muted_apps":
            if isinstance(v, list):
                out[k] = ",".join(str(x).strip() for x in v if str(x).strip())
            else:
                out[k] = str(v)
        elif k == "webhook_type":
            s = str(v).lower()
            if s not in ("generic", "slack", "discord", "telegram", "ntfy", "gotify"):
                raise ValueError("webhook_type must be generic, slack, discord, telegram, ntfy, or gotify.")
            out[k] = s
        elif k == "theme":
            s = str(v).lower()
            if s not in VALID_THEMES:
                raise ValueError(f"theme must be one of: {', '.join(sorted(VALID_THEMES))}.")
            out[k] = s
        elif k == "layout":
            s = str(v).strip().lower()
            if s not in VALID_LAYOUTS:
                raise ValueError("layout must be one of: a, b, c, d, e, f.")
            out[k] = s
        elif k == "system_ports_extra":
            raw_s = str(v or "").strip()
            if not raw_s:
                out[k] = ""
            else:
                parsed_ports = []
                for tok in raw_s.split(","):
                    part = tok.strip()
                    if not part:
                        continue
                    try:
                        pnum = int(part)
                    except ValueError:
                        raise ValueError("system_ports_extra must be comma-separated port numbers (1-65535).")
                    if not (1 <= pnum <= 65535):
                        raise ValueError("system_ports_extra ports must be between 1 and 65535.")
                    if str(pnum) not in parsed_ports:
                        parsed_ports.append(str(pnum))
                out[k] = ",".join(parsed_ports)
        elif k == "accent":
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", str(v)):
                raise ValueError("accent must be a #RRGGBB color.")
            out[k] = str(v)
        elif k == "density":
            if str(v) not in ("compact", "comfy"):
                raise ValueError("density must be compact or comfy.")
            out[k] = str(v)
        else:
            out[k] = str(v)
    return out


@app.get("/api/settings")
async def get_settings_endpoint(user: Dict[str, Any] = Depends(require_auth)):
    settings = await asyncio.to_thread(store.get_settings)
    settings.setdefault("layout", "d")
    settings.setdefault("show_system_ports", "false")
    settings.setdefault("system_ports_extra", "")
    if settings.get("smtp_password"):
        settings["smtp_password"] = "********"
    if user.get("role") != "admin" and settings.get("webhook_url"):
        url = settings["webhook_url"]
        parsed = urlparse(url)
        # Never reveal the path: Slack/webhook URLs end in the secret token.
        settings["webhook_url"] = f"{parsed.scheme}://{parsed.netloc}/…" if parsed.netloc else "********"
    return settings


@app.patch("/api/settings")
async def update_settings_endpoint(settings_dict: Dict[str, Any], user: Dict[str, Any] = Depends(require_admin)):
    try:
        normalized = _normalize_settings(settings_dict)
    except ValueError as e:
        msg = str(e)
        code = "INVALID_SETTING_KEY" if "not recognized" in msg else "INVALID_VALUE"
        raise HTTPException(status_code=400, detail={"code": code, "message": msg})
    if normalized.get("smtp_password") == "********":
        normalized.pop("smtp_password", None)

    global _safe_mode_unlocked_at
    def _persist_settings():
        for k, val_str in normalized.items():
            store.set_setting(k, val_str)
    await asyncio.to_thread(_persist_settings)
    if "public_host" in normalized:
        _invalidate_public_host_cache()
    if "safe_mode" in normalized:
        if normalized["safe_mode"] == "false":
            _safe_mode_unlocked_at = time.time()
        else:
            _safe_mode_unlocked_at = None
        safe_fields = await asyncio.to_thread(_safe_mode_sse_fields)
        _broadcast_sse_message({"type": "update", **safe_fields})
    def _log_and_read():
        store.log_audit_event(user=user.get("username", "admin"), action="settings_update", target=", ".join(sorted(normalized.keys())))
        return store.get_settings()
    return await asyncio.to_thread(_log_and_read)


@app.post("/api/settings/test-webhook")
async def test_webhook_endpoint(
    data: Optional[WebhookTestModel] = None,
    user: Dict[str, Any] = Depends(require_admin)
):
    def _read_webhook_cfg():
        w_url = (data.url if data and data.url else store.get_setting("webhook_url", "")).strip()
        w_t = (data.type if data and data.type else store.get_setting("webhook_type", "generic")).strip()
        return w_url, w_t
    url, w_type = await asyncio.to_thread(_read_webhook_cfg)
    if not url:
        raise HTTPException(
            status_code=400,
            detail={"code": "MISSING_URL", "message": "Webhook URL is not configured. Please provide a URL."}
        )
    ok, msg = await asyncio.to_thread(
        send_webhook_sync,
        url,
        w_type,
        "test",
        "⚓ Portly Webhook Test: Connection and notification delivery successful!",
        {"test": True, "ts": time.time()}
    )
    if not ok:
        raise HTTPException(
            status_code=400,
            detail={"code": "WEBHOOK_FAILED", "message": msg}
        )
    return {"status": "ok", "message": msg, "url": url, "type": w_type}


@app.post("/api/alerts/test-email")
async def test_email_endpoint(payload: Optional[Dict[str, Any]] = None, user: Dict[str, Any] = Depends(require_admin)):
    body = payload or {}
    saved = await asyncio.to_thread(store.get_settings)
    cfg = {
        "smtp_host": str(body.get("smtp_host") or saved.get("smtp_host", "")).strip(),
        "smtp_port": str(body.get("smtp_port") or saved.get("smtp_port", "587")),
        "smtp_user": str(body.get("smtp_user") or saved.get("smtp_user", "")).strip(),
        "smtp_password": (
            saved.get("smtp_password", "")
            if body.get("smtp_password") in (None, "", "********")
            else str(body.get("smtp_password"))
        ),
        "smtp_from": str(body.get("smtp_from") or saved.get("smtp_from", "")).strip(),
        "smtp_to": str(body.get("smtp_to") or saved.get("smtp_to", "")).strip(),
        "smtp_tls": str(body.get("smtp_tls") if body.get("smtp_tls") is not None else saved.get("smtp_tls", "true")),
    }
    ok, msg = await asyncio.to_thread(
        send_email_sync,
        cfg,
        "test",
        "⚓ Portly Email Alert Test: SMTP delivery successful!",
        {"test": True, "ts": time.time()},
    )
    if not ok:
        raise HTTPException(status_code=400, detail={"code": "SMTP_FAILED", "message": msg})
    return {"status": "ok", "message": msg}


# 10. Scan trigger
@app.post("/api/scan")
async def trigger_scan_endpoint(user: Dict[str, Any] = Depends(require_auth)):
    # No force_retry: concurrent scans must not serialize on daemon re-init
    # (each retry holds the client lock across from_env+ping). The 4s throttle
    # in get_docker_client already bounds retries.
    await asyncio.to_thread(get_docker_client)
    await refresh_discovery()
    return {"status": "ok", "apps_count": len(_cached_apps), "conflicts": len(_cached_conflicts)}


# 11. Export & Import
@app.get("/api/export")
async def export_data(
    format: str = "json",
    reveal_secrets: bool = False,
    user: Dict[str, Any] = Depends(require_admin)
):
    actor = user.get("username", "admin")

    def _csv_safe(value: Any) -> Any:
        # Prevent spreadsheet formula injection from attacker-influenced names.
        if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
            return "'" + value
        return value

    def _md_cell(value: Any) -> str:
        return str(value if value is not None else "").replace("|", "\\|").replace("`", "\\`").replace("\n", " ")

    if format == "csv":
        out = io.StringIO()
        writer = csv.writer(out)
        writer.writerow(["Name", "Port", "Source", "Bind", "Category", "Status", "Process/Image"])
        for a in _cached_apps:
            writer.writerow([
                _csv_safe(a.get("name")),
                _csv_safe(a.get("port")),
                _csv_safe(a.get("source")),
                _csv_safe(a.get("bind")),
                _csv_safe(a.get("category_id")),
                _csv_safe(a.get("status")),
                _csv_safe(a.get("image") or a.get("process_name"))
            ])
        await asyncio.to_thread(store.log_event, "export_data", "Exported ports configuration in CSV format", actor=actor)
        return Response(content=out.getvalue(), media_type="text/csv", headers={"Content-Disposition": "attachment; filename=portly-ports.csv"})
    elif format == "markdown":
        lines = ["# Portly - Ports Cheat Sheet\n", "| Port | Name | Source | Bind | Status |", "|---|---|---|---|---|"]
        for a in _cached_apps:
            lines.append(f"| `{_md_cell(a.get('port'))}` | **{_md_cell(a.get('name'))}** | {_md_cell(a.get('source'))} | `{_md_cell(a.get('bind'))}` | {_md_cell(a.get('status'))} |")
        await asyncio.to_thread(store.log_event, "export_data", "Exported ports configuration in Markdown format", actor=actor)
        return Response(content="\n".join(lines), media_type="text/markdown", headers={"Content-Disposition": "attachment; filename=portly-ports.md"})
    else:
        def _build_full_backup():
            custom_apps = store.get_custom_apps()
            settings = store.get_settings()

            if not reveal_secrets:
                sanitized_apps = []
                for ca in custom_apps:
                    item = dict(ca)
                    if "env" in item and isinstance(item["env"], dict):
                        item["env"] = {k: "********" for k in item["env"]}
                    if "custom_headers" in item and isinstance(item["custom_headers"], dict):
                        item["custom_headers"] = {k: "********" for k in item["custom_headers"]}
                    sanitized_apps.append(item)
                custom_apps = sanitized_apps
                if "webhook_url" in settings and settings["webhook_url"]:
                    settings["webhook_url"] = "https://********"
                if "smtp_password" in settings and settings["smtp_password"]:
                    settings["smtp_password"] = "********"

            store.log_event("export_data", f"Exported full system backup (reveal_secrets={reveal_secrets})", actor=actor)

            return {
                "categories": store.get_categories(),
                "rules": store.get_rules(),
                "custom_apps": custom_apps,
                "views": store.get_views(),
                "app_overrides": store.get_all_app_overrides(),
                "settings": settings,
                "port_reservations": store.get_port_reservations(),
                "compose_stacks": store.get_compose_stacks(),
            }

        backup = await asyncio.to_thread(_build_full_backup)
        return JSONResponse(content=backup)


@app.get("/api/backups")
async def list_scheduled_backups(user: Dict[str, Any] = Depends(require_admin)):
    def _scan():
        bdir = os.path.join(os.path.dirname(store.db_path), "backups")
        interval = os.getenv("PORTLY_BACKUP_INTERVAL_HOURS", "0")
        keep = os.getenv("PORTLY_BACKUP_KEEP", "7")
        if not os.path.isdir(bdir):
            return {"interval_hours": interval, "keep": keep, "files": []}
        items = []
        for fname in sorted(os.listdir(bdir), reverse=True):
            if re.fullmatch(r"portly-backup-\d{8}-\d{6}\.json", fname):
                fpath = os.path.join(bdir, fname)
                st = os.stat(fpath)
                items.append({"name": fname, "size_bytes": st.st_size, "mtime": st.st_mtime})
        return {"interval_hours": interval, "keep": keep, "files": items}

    return await asyncio.to_thread(_scan)


@app.get("/api/backups/{filename}")
async def download_scheduled_backup(filename: str, user: Dict[str, Any] = Depends(require_admin)):
    if not re.fullmatch(r"portly-backup-\d{8}-\d{6}\.json", filename):
        raise HTTPException(status_code=400, detail={"code": "INVALID_FILENAME", "message": "Invalid backup filename"})
    bdir = os.path.join(os.path.dirname(store.db_path), "backups")
    fpath = os.path.join(bdir, filename)
    if not os.path.isfile(fpath):
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Backup not found"})
    return FileResponse(fpath, media_type="application/json", filename=filename)


APP_OVERRIDE_TYPES = {
    "id": str, "source": str, "name": str, "icon": str, "category_id": str,
    "tags": list, "notes": str, "pinned": bool, "hidden": bool,
    "sort_order": int, "url_override": str, "created_at": (int, float),
}


def _valid_override_field(key: str, value: Any) -> bool:
    if key not in APP_OVERRIDE_TYPES:
        return False
    if value is None:
        return key != "tags"
    expected = APP_OVERRIDE_TYPES[key]
    if expected is int:
        return type(value) is int  # bool is an int subclass; reject it here
    if expected is bool:
        return type(value) is bool
    if not isinstance(value, expected):
        return False
    if key == "tags":
        return all(isinstance(t, str) for t in value)
    return True


@app.post("/api/import")
async def import_data(backup: Dict[str, Any], user: Dict[str, Any] = Depends(require_admin)):
    # Validate EVERY section before writing anything, then apply in one DB
    # transaction so a malformed backup cannot leave half-imported state.
    required = {
        "categories": {"id": str, "name": str, "color": str},
        "rules": {"id": str, "category_id": str, "field": str, "operator": str, "value": str},
        "custom_apps": {"id": str, "name": str, "port": int},
        "views": {"id": str, "name": str},
        "port_reservations": {"id": str, "port": int, "name": str},
        "compose_stacks": {"name": str, "compose_yaml": str},
    }
    for section, fields in required.items():
        entries = backup.get(section, [])
        if not isinstance(entries, list) or any(
            not isinstance(e, dict) or any(
                k not in e or not isinstance(e[k], t) or (t is int and type(e[k]) is not int)
                for k, t in fields.items()
            )
            for e in entries
        ):
            raise HTTPException(status_code=400, detail={"code": "INVALID_BACKUP", "message": f"Invalid {section} section in backup."})
    for section in ("app_overrides", "settings"):
        if not isinstance(backup.get(section, {}), dict):
            raise HTTPException(status_code=400, detail={"code": "INVALID_BACKUP", "message": f"Invalid {section} section in backup."})

    for ca in backup.get("custom_apps", []):
        for key in ("env", "custom_headers"):
            if key in ca and ca[key] is not None and not isinstance(ca[key], dict):
                raise HTTPException(status_code=400, detail={"code": "INVALID_BACKUP", "message": f"Invalid {key} in custom_apps entry."})
        if "expected_status" in ca and not isinstance(ca["expected_status"], str):
            raise HTTPException(status_code=400, detail={"code": "INVALID_BACKUP", "message": "Invalid expected_status in custom_apps entry."})
    for v in backup.get("views", []):
        for key in ("filters", "sort"):
            if key in v and not isinstance(v[key], dict):
                raise HTTPException(status_code=400, detail={"code": "INVALID_BACKUP", "message": f"Invalid {key} in views entry."})
        if "columns" in v and not isinstance(v["columns"], list):
            raise HTTPException(status_code=400, detail={"code": "INVALID_BACKUP", "message": "Invalid columns in views entry."})

    for app_id, ov in backup.get("app_overrides", {}).items():
        if not isinstance(app_id, str) or not isinstance(ov, dict) or not all(
            _valid_override_field(k, v) for k, v in ov.items()
        ):
            raise HTTPException(
                status_code=400,
                detail={"code": "INVALID_BACKUP", "message": f"Invalid app_overrides entry for '{app_id}'."}
            )
    try:
        normalized_settings = _normalize_settings(backup.get("settings", {}))
    except ValueError as e:
        raise HTTPException(status_code=400, detail={"code": "INVALID_BACKUP", "message": f"Invalid settings section: {e}"})

    to_apply = dict(backup)
    to_apply["settings"] = normalized_settings
    def _apply_and_log_import():
        store.apply_import(to_apply)
        store.log_audit_event(user=user.get("username", "admin"), action="import_backup", target="full system restore")
    await asyncio.to_thread(_apply_and_log_import)

    global _safe_mode_unlocked_at
    if "public_host" in normalized_settings:
        _invalidate_public_host_cache()
    if "safe_mode" in normalized_settings:
        _safe_mode_unlocked_at = time.time() if normalized_settings["safe_mode"] == "false" else None
    await refresh_discovery()
    return {"status": "imported"}


# 12. Authentication & User Management Endpoints
def _oidc_config() -> Dict[str, str]:
    return {
        "issuer": os.getenv("PORTLY_OIDC_ISSUER", "").strip().rstrip("/"),
        "client_id": os.getenv("PORTLY_OIDC_CLIENT_ID", "").strip(),
        "client_secret": os.getenv("PORTLY_OIDC_CLIENT_SECRET", "").strip(),
        "redirect_uri": os.getenv("PORTLY_OIDC_REDIRECT_URI", "").strip(),
        "provider_name": os.getenv("PORTLY_OIDC_PROVIDER_NAME", "SSO").strip() or "SSO",
        "auto_provision": os.getenv("PORTLY_OIDC_AUTO_PROVISION", "false").strip().lower(),
    }


def _oidc_enabled() -> bool:
    cfg = _oidc_config()
    return bool(cfg["issuer"] and cfg["client_id"] and cfg["client_secret"])


_oidc_states: Dict[str, Dict[str, Any]] = {}
_oidc_discovery_cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}


def _get_oidc_discovery(issuer: str) -> Dict[str, Any]:
    import urllib.request
    now = time.time()
    cached = _oidc_discovery_cache.get(issuer)
    if cached and (now - cached[0]) < 300:
        return cached[1]
    url = f"{issuer}/.well-known/openid-configuration"
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=8) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    _oidc_discovery_cache[issuer] = (now, data)
    return data


@app.get("/api/auth/me")
async def auth_me(user: Optional[Dict[str, Any]] = Depends(get_current_user)):
    user_count = await asyncio.to_thread(store.get_user_count)
    cfg = _oidc_config()
    return {
        "authenticated": user is not None and user.get("role") != "setup",
        "user": user if (user and user.get("role") != "setup") else None,
        "needs_setup": user_count == 0,
        "oidc_enabled": bool(cfg["issuer"] and cfg["client_id"] and cfg["client_secret"]),
        "oidc_provider": cfg["provider_name"],
    }


def _wants_token_in_body(request: Request) -> bool:
    """Session tokens are cookie-only for browsers; CLI clients may opt in."""
    return (
        request.headers.get("x-portly-client", "").strip().lower() == "cli"
        or request.query_params.get("return_token", "").strip().lower() in ("1", "true")
    )


@app.post("/api/auth/setup")
async def auth_setup(data: SetupModel, request: Request, response: Response):
    if await asyncio.to_thread(store.get_user_count) > 0:
        raise HTTPException(status_code=400, detail={"code": "SETUP_DONE", "message": "Admin account is already configured"})

    # Setup token verification if in server mode or remote access
    mode = os.getenv("PORTLY_MODE", "desktop").lower()
    host = os.getenv("PORTLY_HOST", "127.0.0.1")
    allow_insecure = os.getenv("PORTLY_ALLOW_INSECURE_BIND", "false").lower() in ("true", "1")
    is_remote = _is_remote_request(request)

    if (mode == "server" or host in ("0.0.0.0", "::") or is_remote) and not allow_insecure:
        ip = get_client_ip(request)
        if not auth.check_rate_limit(f"setup:{ip}"):
            raise HTTPException(status_code=429, detail={"code": "RATE_LIMITED", "message": "Too many failed setup attempts. Please wait 15 minutes."})
        if not data.setup_token or not auth.verify_setup_token(data.setup_token):
            auth.record_failed_attempt(f"setup:{ip}")
            raise HTTPException(
                status_code=403,
                detail={"code": "INVALID_SETUP_TOKEN", "message": "Valid setup token is required to initialize server mode."}
            )

    # Password validation (min 10 chars)
    pw_ok, pw_err = auth.validate_password(data.password)
    if not pw_ok:
        raise HTTPException(status_code=400, detail={"code": "WEAK_PASSWORD", "message": pw_err})

    pw_hash = await asyncio.to_thread(auth.hash_password, data.password)
    user_id = f"u_{uuid.uuid4().hex[:12]}"
    # Atomic first-run: concurrent requests must not both create an admin.
    def _create_first_admin():
        with _setup_lock:
            if store.get_user_count() > 0:
                return None
            created = store.create_user(user_id, data.username, pw_hash, role="admin")
            auth.consume_setup_token()
            return created
    user = await asyncio.to_thread(_create_first_admin)
    if user is None:
        raise HTTPException(status_code=400, detail={"code": "SETUP_DONE", "message": "Admin account is already configured"})

    token = await asyncio.to_thread(auth.create_session, user["id"], user["username"], role="admin")
    response.set_cookie(key="portly_session", value=token, httponly=True, samesite="lax", secure=_is_secure_request(request), max_age=86400 * 7, path="/")
    body = {"status": "ok", "username": user["username"], "role": "admin"}
    if _wants_token_in_body(request):
        body["token"] = token
    return body


@app.post("/api/auth/login")
async def auth_login(data: LoginModel, request: Request, response: Response):
    ip = get_client_ip(request)

    # Rate limit: strict per username, looser per IP (S-1 / N-3)
    if not auth.check_login_rate_limits(ip, data.username):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={"code": "RATE_LIMITED", "message": "Too many failed login attempts. Please wait 15 minutes."}
        )

    user = await asyncio.to_thread(store.get_user, data.username)
    if not user:
        # Constant-time dummy verify to prevent user enumeration
        await asyncio.to_thread(auth.verify_dummy_password, data.password)
        auth.record_failed_login(ip, data.username)
        raise HTTPException(status_code=401, detail={"code": "INVALID_CREDENTIALS", "message": "Invalid username or password"})

    if not await asyncio.to_thread(auth.verify_password, data.password, user["password_hash"]):
        auth.record_failed_login(ip, data.username)
        await asyncio.to_thread(store.log_event, "auth.login_failed", f"Failed login for '{data.username}'", actor=data.username)
        raise HTTPException(status_code=401, detail={"code": "INVALID_CREDENTIALS", "message": "Invalid username or password"})

    if user.get("totp_enabled"):
        if not data.totp_code:
            raise HTTPException(
                status_code=401,
                detail={"code": "TOTP_REQUIRED", "message": "Two-factor authentication code required"},
            )
        if not auth.verify_totp_code(user.get("totp_secret") or "", data.totp_code):
            auth.record_failed_login(ip, data.username)
            await asyncio.to_thread(store.log_event, "auth.totp_failed", f"Invalid 2FA code for '{data.username}'", actor=data.username)
            raise HTTPException(
                status_code=401,
                detail={"code": "INVALID_TOTP", "message": "Invalid two-factor authentication code"},
            )

    auth.clear_failed_login(data.username)
    def _finish_login():
        store.log_event("auth.login", f"User '{user['username']}' logged in", actor=user["username"])
        return auth.create_session(user["id"], user["username"], role=user.get("role", "admin"))
    token = await asyncio.to_thread(_finish_login)
    response.set_cookie(key="portly_session", value=token, httponly=True, samesite="lax", secure=_is_secure_request(request), max_age=86400 * 7, path="/")
    body = {"status": "ok", "username": user["username"], "role": user.get("role", "admin")}
    if _wants_token_in_body(request):
        body["token"] = token
    return body


@app.post("/api/auth/logout")
async def auth_logout(response: Response, session_token: Optional[str] = Cookie(None, alias="portly_session")):
    if session_token:
        await asyncio.to_thread(auth.revoke_session, session_token)
    response.delete_cookie(key="portly_session", path="/")
    return {"status": "logged_out"}


@app.post("/api/auth/totp/setup")
async def auth_totp_setup(user: Dict[str, Any] = Depends(require_auth)):
    if user.get("role") == "setup" or not user.get("user_id"):
        raise HTTPException(status_code=403, detail={"code": "AUTH_REQUIRED", "message": "Authenticated user account required"})
    db_user = await asyncio.to_thread(store.get_user_by_id, user["user_id"])
    if not db_user:
        raise HTTPException(status_code=404, detail={"code": "USER_NOT_FOUND", "message": "User not found"})
    if db_user.get("totp_enabled"):
        raise HTTPException(status_code=400, detail={"code": "TOTP_ALREADY_ENABLED", "message": "2FA is already enabled"})
    secret = auth.generate_totp_secret()
    await asyncio.to_thread(store.set_user_totp, db_user["id"], secret, False)
    uri = auth.totp_provisioning_uri(db_user["username"], secret)
    return {"secret": secret, "otpauth_uri": uri}


@app.post("/api/auth/totp/enable")
async def auth_totp_enable(data: TotpVerifyModel, user: Dict[str, Any] = Depends(require_auth)):
    if user.get("role") == "setup" or not user.get("user_id"):
        raise HTTPException(status_code=403, detail={"code": "AUTH_REQUIRED", "message": "Authenticated user account required"})
    db_user = await asyncio.to_thread(store.get_user_by_id, user["user_id"])
    if not db_user:
        raise HTTPException(status_code=404, detail={"code": "USER_NOT_FOUND", "message": "User not found"})
    if not await asyncio.to_thread(auth.verify_password, data.password, db_user["password_hash"]):
        raise HTTPException(status_code=401, detail={"code": "INVALID_PASSWORD", "message": "Current password is incorrect"})
    secret = db_user.get("totp_secret") or ""
    if not secret:
        raise HTTPException(status_code=400, detail={"code": "TOTP_NOT_SETUP", "message": "Run 2FA setup first"})
    if not auth.verify_totp_code(secret, data.code):
        raise HTTPException(status_code=400, detail={"code": "INVALID_TOTP", "message": "Invalid 2FA verification code"})
    await asyncio.to_thread(store.set_user_totp, db_user["id"], secret, True)
    auth.invalidate_session_cache()
    await asyncio.to_thread(store.log_event, "auth.totp_enabled", f"User '{db_user['username']}' enabled 2FA", actor=db_user["username"])
    return {"status": "ok", "totp_enabled": True}


@app.post("/api/auth/totp/disable")
async def auth_totp_disable(data: TotpDisableModel, user: Dict[str, Any] = Depends(require_auth)):
    if user.get("role") == "setup" or not user.get("user_id"):
        raise HTTPException(status_code=403, detail={"code": "AUTH_REQUIRED", "message": "Authenticated user account required"})
    db_user = await asyncio.to_thread(store.get_user_by_id, user["user_id"])
    if not db_user:
        raise HTTPException(status_code=404, detail={"code": "USER_NOT_FOUND", "message": "User not found"})
    if not await asyncio.to_thread(auth.verify_password, data.password, db_user["password_hash"]):
        raise HTTPException(status_code=401, detail={"code": "INVALID_PASSWORD", "message": "Current password is incorrect"})
    if db_user.get("totp_enabled"):
        if not data.code or not auth.verify_totp_code(db_user.get("totp_secret") or "", data.code):
            raise HTTPException(status_code=400, detail={"code": "INVALID_TOTP", "message": "Valid 2FA code required to disable 2FA"})
    await asyncio.to_thread(store.set_user_totp, db_user["id"], None, False)
    auth.invalidate_session_cache()
    await asyncio.to_thread(store.log_event, "auth.totp_disabled", f"User '{db_user['username']}' disabled 2FA", actor=db_user["username"])
    return {"status": "ok", "totp_enabled": False}


def _oidc_redirect_uri(request: Request, cfg: Dict[str, str]) -> str:
    if cfg["redirect_uri"]:
        return cfg["redirect_uri"]
    scheme = "https" if _is_secure_request(request) else request.url.scheme
    host = request.headers.get("host", "127.0.0.1:5533")
    return f"{scheme}://{host}/api/auth/oidc/callback"


@app.get("/api/auth/oidc/status")
async def auth_oidc_status():
    cfg = _oidc_config()
    return {
        "enabled": bool(cfg["issuer"] and cfg["client_id"] and cfg["client_secret"]),
        "provider_name": cfg["provider_name"],
    }


@app.get("/api/auth/oidc/login")
async def auth_oidc_login(request: Request):
    import base64
    import hashlib
    import secrets
    from urllib.parse import urlencode

    cfg = _oidc_config()
    if not (cfg["issuer"] and cfg["client_id"] and cfg["client_secret"]):
        raise HTTPException(status_code=404, detail={"code": "OIDC_DISABLED", "message": "OIDC SSO is not configured"})
    try:
        disc = await asyncio.to_thread(_get_oidc_discovery, cfg["issuer"])
    except Exception as e:
        raise HTTPException(status_code=502, detail={"code": "OIDC_DISCOVERY_ERROR", "message": f"OIDC discovery failed: {e}"})
    auth_ep = disc.get("authorization_endpoint")
    if not auth_ep:
        raise HTTPException(status_code=502, detail={"code": "OIDC_DISCOVERY_ERROR", "message": "Missing authorization_endpoint"})

    now = time.time()
    for k in [k for k, v in _oidc_states.items() if now - v["created_at"] > 600]:
        _oidc_states.pop(k, None)
    if len(_oidc_states) >= 128:
        _oidc_states.pop(next(iter(_oidc_states)), None)

    state = secrets.token_urlsafe(24)
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).decode("ascii").rstrip("=")
    _oidc_states[state] = {"verifier": verifier, "created_at": now}

    params = urlencode({
        "response_type": "code",
        "client_id": cfg["client_id"],
        "redirect_uri": _oidc_redirect_uri(request, cfg),
        "scope": "openid profile email",
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    })
    return RedirectResponse(url=f"{auth_ep}?{params}", status_code=302)


@app.get("/api/auth/oidc/callback")
async def auth_oidc_callback(
    request: Request,
    code: Optional[str] = Query(None),
    state: Optional[str] = Query(None),
    error: Optional[str] = Query(None),
):
    import secrets
    import urllib.request
    from urllib.parse import urlencode

    if error:
        raise HTTPException(status_code=401, detail={"code": "OIDC_ERROR", "message": error})
    cfg = _oidc_config()
    if not (cfg["issuer"] and cfg["client_id"] and cfg["client_secret"]):
        raise HTTPException(status_code=404, detail={"code": "OIDC_DISABLED", "message": "OIDC SSO is not configured"})
    entry = _oidc_states.pop(state or "", None)
    if not entry or (time.time() - entry["created_at"]) > 600 or not code:
        raise HTTPException(status_code=400, detail={"code": "INVALID_OIDC_STATE", "message": "Invalid or expired OIDC login state"})

    def _exchange_and_userinfo():
        disc = _get_oidc_discovery(cfg["issuer"])
        token_ep = disc.get("token_endpoint")
        userinfo_ep = disc.get("userinfo_endpoint")
        if not token_ep or not userinfo_ep:
            raise RuntimeError("OIDC discovery missing token_endpoint or userinfo_endpoint")
        body = urlencode({
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": _oidc_redirect_uri(request, cfg),
            "client_id": cfg["client_id"],
            "client_secret": cfg["client_secret"],
            "code_verifier": entry["verifier"],
        }).encode("utf-8")
        req = urllib.request.Request(token_ep, data=body, headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            tok_data = json.loads(resp.read().decode("utf-8"))
        access_tok = tok_data.get("access_token")
        if not access_tok:
            raise RuntimeError("OIDC token response missing access_token")
        u_req = urllib.request.Request(userinfo_ep, headers={"Authorization": f"Bearer {access_tok}", "Accept": "application/json"})
        with urllib.request.urlopen(u_req, timeout=10) as u_resp:
            return json.loads(u_resp.read().decode("utf-8"))

    try:
        userinfo = await asyncio.to_thread(_exchange_and_userinfo)
    except Exception as e:
        raise HTTPException(status_code=502, detail={"code": "OIDC_EXCHANGE_FAILED", "message": f"OIDC login failed: {e}"})

    username = (userinfo.get("preferred_username") or userinfo.get("email") or userinfo.get("sub") or "").strip()
    if not username:
        raise HTTPException(status_code=401, detail={"code": "OIDC_NO_USERNAME", "message": "OIDC provider did not return a username"})

    db_user = await asyncio.to_thread(store.get_user, username)
    if not db_user:
        if cfg["auto_provision"] in ("viewer", "admin"):
            pw_hash = await asyncio.to_thread(auth.hash_password, secrets.token_urlsafe(32))
            uid = f"u_{uuid.uuid4().hex[:12]}"
            db_user = await asyncio.to_thread(store.create_user, uid, username, pw_hash, cfg["auto_provision"])
        else:
            raise HTTPException(status_code=403, detail={"code": "OIDC_USER_NOT_FOUND", "message": f"User '{username}' is not provisioned in Portly"})

    token = await asyncio.to_thread(auth.create_session, db_user["id"], db_user["username"], role=db_user.get("role", "viewer"))
    await asyncio.to_thread(store.log_event, "auth.oidc_login", f"User '{db_user['username']}' signed in via OIDC", actor=db_user["username"])
    resp = RedirectResponse(url="/", status_code=302)
    resp.set_cookie(key="portly_session", value=token, httponly=True, samesite="lax", secure=_is_secure_request(request), max_age=86400 * 7, path="/")
    return resp


# User Management Endpoints (S-5)
@app.get("/api/users")
async def list_users_endpoint(user: Dict[str, Any] = Depends(require_admin)):
    return await asyncio.to_thread(store.list_users)


@app.post("/api/users")
async def create_user_endpoint(data: UserCreateModel, user: Dict[str, Any] = Depends(require_admin)):
    pw_ok, pw_err = auth.validate_password(data.password)
    if not pw_ok:
        raise HTTPException(status_code=400, detail={"code": "WEAK_PASSWORD", "message": pw_err})

    role = data.role.lower()
    if role not in ("admin", "viewer"):
        raise HTTPException(status_code=400, detail={"code": "INVALID_ROLE", "message": "Role must be 'admin' or 'viewer'"})

    existing = await asyncio.to_thread(store.get_user, data.username)
    if existing:
        raise HTTPException(status_code=400, detail={"code": "USER_EXISTS", "message": f"User '{data.username}' already exists."})

    user_id = f"u_{uuid.uuid4().hex[:12]}"
    pw_hash = await asyncio.to_thread(auth.hash_password, data.password)
    def _create_and_log():
        created_user = store.create_user(user_id, data.username, pw_hash, role=role)
        store.log_event("user.create", f"Created user {data.username} with role {role}", actor=user["username"])
        return created_user
    created = await asyncio.to_thread(_create_and_log)
    return {"status": "ok", "user": created}


@app.delete("/api/users/{user_id}")
async def delete_user_endpoint(user_id: str, user: Dict[str, Any] = Depends(require_admin)):
    if user_id == user.get("user_id"):
        raise HTTPException(status_code=400, detail={"code": "CANNOT_DELETE_SELF", "message": "You cannot delete your own account."})

    target_user = await asyncio.to_thread(store.get_user_by_id, user_id)
    if not target_user:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "User not found."})

    def _delete_and_log():
        store.delete_user(user_id)
        auth.revoke_all_sessions(user_id)
        store.log_event("user.delete", f"Deleted user {target_user['username']} ({user_id})", actor=user["username"])
    await asyncio.to_thread(_delete_and_log)
    return {"status": "deleted", "id": user_id}


@app.patch("/api/users/{user_id}/role")
async def update_user_role_endpoint(user_id: str, data: UserRoleModel, user: Dict[str, Any] = Depends(require_admin)):
    role = data.role.lower()
    if role not in ("admin", "viewer"):
        raise HTTPException(status_code=400, detail={"code": "INVALID_ROLE", "message": "Role must be 'admin' or 'viewer'"})

    target_user = await asyncio.to_thread(store.get_user_by_id, user_id)
    if not target_user:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "User not found."})

    if role == "viewer":
        users = await asyncio.to_thread(store.list_users)
        listed = next((u for u in users if u.get("id") == user_id), None)
        if listed and listed.get("role") == "admin" and sum(1 for u in users if u.get("role") == "admin") <= 1:
            raise HTTPException(
                status_code=400,
                detail={"code": "LAST_ADMIN", "message": "Cannot demote the last remaining admin."}
            )

    def _update_role_and_log():
        store.update_user_role(user_id, role)
        auth.revoke_all_sessions(user_id)
        store.log_event("user.role_change", f"Changed role of user {target_user['username']} to {role}", actor=user["username"])
    await asyncio.to_thread(_update_role_and_log)
    return {"status": "updated", "id": user_id, "role": role}


@app.post("/api/users/{user_id}/password")
async def update_user_password_endpoint(
    user_id: str,
    data: UserPasswordModel,
    request: Request,
    response: Response,
    user: Dict[str, Any] = Depends(require_auth)
):
    is_admin = user.get("role") == "admin"
    is_self = user.get("user_id") == user_id
    if not is_admin and not is_self:
        raise HTTPException(status_code=403, detail={"code": "FORBIDDEN", "message": "You can only update your own password."})

    target_user = await asyncio.to_thread(store.get_user_by_id, user_id)
    if not target_user:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "User not found."})

    # If updating self, verify current password
    if not is_admin:
        if not data.current_password or not await asyncio.to_thread(auth.verify_password, data.current_password, target_user["password_hash"]):
            raise HTTPException(status_code=400, detail={"code": "INVALID_PASSWORD", "message": "Current password is incorrect."})

    pw_ok, pw_err = auth.validate_password(data.new_password)
    if not pw_ok:
        raise HTTPException(status_code=400, detail={"code": "WEAK_PASSWORD", "message": pw_err})

    pw_hash = await asyncio.to_thread(auth.hash_password, data.new_password)
    def _update_pw_and_log():
        store.update_user_password(user_id, pw_hash)
        auth.revoke_all_sessions(user_id)
        store.log_event("user.password_change", f"Password changed for user {target_user['username']}", actor=user["username"])
        if is_self:
            return auth.create_session(target_user["id"], target_user["username"], role=target_user.get("role", "admin"))
        return None
    token = await asyncio.to_thread(_update_pw_and_log)
    if is_self and token:
        # Keep the current browser signed in with a fresh session; all other
        # sessions (other browsers) were revoked above.
        response.set_cookie(key="portly_session", value=token, httponly=True, samesite="lax", secure=_is_secure_request(request), max_age=86400 * 7, path="/")
    return {"status": "updated"}


# Audit Logs Endpoint (S-6)
@app.get("/api/audit-logs")
async def get_audit_logs_endpoint(
    limit: int = Query(100, ge=1, le=1000),
    event_type: Optional[str] = None,
    user: Dict[str, Any] = Depends(require_admin)
):
    return await asyncio.to_thread(store.get_events, limit=limit, event_type=event_type)


# 13. Real-time SSE Stream
@app.get("/api/stream")
async def sse_stream(request: Request, user: Dict[str, Any] = Depends(require_auth)):
    _mark_client_activity()
    if len(_sse_subscribers) >= 64:
        raise HTTPException(status_code=503, detail={"code": "SSE_LIMIT", "message": "Too many live subscribers. Close a tab and retry."})
    q = asyncio.Queue(maxsize=32)

    # Build the snapshot BEFORE registering: a failure here must not leak a
    # queue that no generator will ever clean up.
    docker_running = sum(1 for a in _cached_apps if a.get("source") == "docker" and a.get("status") == "up")
    initial_stats = await asyncio.to_thread(
        get_current_stats,
        containers_running=docker_running,
        listening_count=len(_cached_apps),
        conflict_count=len(_cached_conflicts),
    )
    docker_avail, docker_err = await asyncio.to_thread(is_docker_available)
    safe_mode_fields = await asyncio.to_thread(_safe_mode_sse_fields)
    safe_apps = [redact_app_for_summary(a) for a in _cached_apps]

    initial_payload = {
        "type": "snapshot",
        "apps": safe_apps,
        "conflicts": _cached_conflicts,
        "stats": initial_stats,
        "docker_status": {
            "available": docker_avail,
            "message": docker_err,
        },
        "last_scan": _last_scan_time,
        "app_metrics": _build_app_metrics(safe_apps),
        **safe_mode_fields,
    }
    initial_msg = json.dumps(initial_payload)

    async def event_generator():
        # Registration and removal live in the same try/finally so an aborted
        # stream (client gone before the first yield) cannot leak a subscriber.
        _sse_subscribers.append(q)
        set_active_clients(len(_sse_subscribers))
        try:
            q.put_nowait(initial_msg)
            while True:
                if await request.is_disconnected():
                    break
                try:
                    data = await asyncio.wait_for(q.get(), timeout=15.0)
                    yield {
                        "event": _sse_event_name(data),
                        "data": data,
                    }
                except asyncio.TimeoutError:
                    yield {
                        "event": "ping",
                        "data": json.dumps({"ts": time.time()})
                    }
        finally:
            if q in _sse_subscribers:
                _sse_subscribers.remove(q)
            set_active_clients(len(_sse_subscribers))

    return EventSourceResponse(event_generator())


# 14. Static Frontend Mount & PWA Assets
FRONTEND_DIST = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend", "dist")

@app.get("/manifest.webmanifest")
@app.get("/manifest.json")
async def get_manifest():
    manifest_file = os.path.join(FRONTEND_DIST, "manifest.webmanifest")
    if os.path.isfile(manifest_file):
        return FileResponse(manifest_file, media_type="application/manifest+json")
    manifest_data = {
        "name": "Portly - Port & Container Dashboard",
        "short_name": "Portly",
        "description": "Real-time local port, container, and reverse proxy manager",
        "start_url": "/",
        "display": "standalone",
        "background_color": "#0A0B0F",
        "theme_color": "#0A0B0F",
        "icons": [
            {"src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any maskable"},
            {"src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"},
            {"src": "/icons/icon.svg", "sizes": "any", "type": "image/svg+xml"}
        ]
    }
    return Response(content=json.dumps(manifest_data), media_type="application/manifest+json")


@app.get("/sw.js")
async def get_service_worker():
    sw_file = os.path.join(FRONTEND_DIST, "sw.js")
    if os.path.isfile(sw_file):
        return FileResponse(sw_file, media_type="application/javascript", headers={"Service-Worker-Allowed": "/"})
    sw_script = "self.addEventListener('install', e => self.skipWaiting()); self.addEventListener('activate', e => self.clients.claim());"
    return Response(content=sw_script, media_type="application/javascript", headers={"Service-Worker-Allowed": "/"})


if os.path.isdir(FRONTEND_DIST):
    app.mount("/assets", StaticFiles(directory=os.path.join(FRONTEND_DIST, "assets")), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not Found")

        clean_parts = [p for p in full_path.replace("\\", "/").split("/") if p]
        if ".." in clean_parts or "\0" in full_path:
            raise HTTPException(status_code=404, detail="Not Found")

        real_frontend = os.path.abspath(FRONTEND_DIST)
        try:
            file_path = os.path.abspath(os.path.join(real_frontend, full_path.lstrip("/\\")))
            if os.path.commonpath([real_frontend, file_path]) != real_frontend:
                raise HTTPException(status_code=404, detail="Not Found")
        except (ValueError, OSError):
            raise HTTPException(status_code=404, detail="Not Found")

        if os.path.isfile(file_path):
            return FileResponse(file_path)

        index_file = os.path.join(real_frontend, "index.html")
        if os.path.isfile(index_file):
            return FileResponse(index_file)
        raise HTTPException(status_code=404, detail="Not Found")
