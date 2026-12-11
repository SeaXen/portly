"""Cached non-blocking HTTP/TLS listener probe (Task 2.3)."""

from __future__ import annotations

import asyncio
import ssl
import time
from typing import Any, Dict, Optional, Tuple

_TLS_PORTS = frozenset({443, 8443, 9443})
_LOCAL_BINDS = frozenset({"0.0.0.0", "::", "", "127.0.0.1", "::1", "localhost"})


def _normalize_probe_host(host: str) -> str:
    h = (host or "").strip().strip("[]").lower()
    if h in ("0.0.0.0", "::", "", "localhost", "::1"):
        return "127.0.0.1"
    return h


def probe_target_for_app(app: Dict[str, Any]) -> Optional[Tuple[str, int]]:
    """Return (host, port) to probe locally, or None for non-TCP / port-0 / remote custom targets."""
    if (app.get("proto") or "tcp").lower() != "tcp":
        return None
    try:
        port = int(app.get("port") or 0)
    except (TypeError, ValueError):
        return None
    if port <= 0 or port > 65535:
        return None

    source = (app.get("source") or "").lower()
    if source == "custom":
        raw_host = (app.get("host") or "").strip().strip("[]").lower()
        if raw_host not in _LOCAL_BINDS:
            return None
        return ("127.0.0.1", port)

    bind = (app.get("bind") or "").strip().strip("[]").lower()
    if bind in ("none",):
        return None
    if bind in _LOCAL_BINDS:
        return ("127.0.0.1", port)
    # Host/docker interface IP on this host
    return (bind, port)


class WebProbe:
    """In-memory TTL-cached TCP/TLS HEAD probe that detects HTTP-speaking listeners."""

    def __init__(self, ttl_sec: float = 300.0, timeout_sec: float = 0.6) -> None:
        self.ttl_sec = float(ttl_sec)
        self.timeout_sec = float(timeout_sec)
        self._cache: Dict[Tuple[str, int], Tuple[bool, float]] = {}

    def cached(self, host: str, port: int) -> Optional[bool]:
        key = (_normalize_probe_host(host), int(port))
        entry = self._cache.get(key)
        if entry is None:
            return None
        val, expires_at = entry
        if time.monotonic() >= expires_at:
            self._cache.pop(key, None)
            return None
        return val

    def clear(self) -> None:
        self._cache.clear()

    async def _attempt(self, host: str, port: int, use_tls: bool) -> Tuple[bool, bool]:
        """Try one HEAD / HTTP/1.0 exchange. Returns (is_http, maybe_tls_mismatch)."""
        writer = None
        try:
            ssl_ctx = None
            if use_tls:
                ssl_ctx = ssl.create_default_context()
                ssl_ctx.check_hostname = False
                ssl_ctx.verify_mode = ssl.CERT_NONE
            reader, writer = await asyncio.wait_for(
                asyncio.open_connection(host, port, ssl=ssl_ctx),
                timeout=self.timeout_sec,
            )
            writer.write(b"HEAD / HTTP/1.0\r\nHost: localhost\r\nConnection: close\r\n\r\n")
            await asyncio.wait_for(writer.drain(), timeout=self.timeout_sec)
            head = await asyncio.wait_for(reader.read(32), timeout=self.timeout_sec)
            if head.upper().startswith(b"HTTP/"):
                return True, False
            return False, (not use_tls and len(head) == 0)
        except (ConnectionResetError, BrokenPipeError, EOFError):
            return False, not use_tls
        except Exception:
            return False, False
        finally:
            if writer is not None:
                try:
                    writer.close()
                    await asyncio.wait_for(writer.wait_closed(), timeout=0.2)
                except Exception:
                    pass

    async def probe(self, host: str, port: int) -> bool:
        norm = _normalize_probe_host(host)
        p = int(port)
        existing = self.cached(norm, p)
        if existing is not None:
            return existing

        prefer_tls = p in _TLS_PORTS
        ok, retry_tls = await self._attempt(norm, p, use_tls=prefer_tls)
        if not ok and not prefer_tls and retry_tls:
            ok, _ = await self._attempt(norm, p, use_tls=True)

        self._cache[(norm, p)] = (ok, time.monotonic() + self.ttl_sec)
        return ok


_shared_web_probe = WebProbe()


def get_shared_web_probe() -> WebProbe:
    return _shared_web_probe
