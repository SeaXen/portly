"""Health checking service for HTTP/HTTPS and TCP endpoints with SSRF guards and degraded state detection."""

import ipaddress
import logging
import os
import socket
import ssl
import time
from typing import Any, Dict, Optional, Tuple
import urllib.error
import urllib.parse
import urllib.request

logger = logging.getLogger("portly.health")

_IPV6_ULA = ipaddress.ip_network("fc00::/7")
_WILDCARD_HOSTS = ("0.0.0.0", "::", "")


def unbracket_host(host: Optional[str]) -> str:
    """Strip surrounding IPv6 square brackets from a host string."""
    clean = (host or "").strip()
    if clean.startswith("[") and clean.endswith("]"):
        return clean[1:-1].strip()
    return clean


def resolve_app_scheme(app: Dict[str, Any]) -> str:
    """Determine whether an app should be probed over https or http."""
    port = app.get("port") or 0
    url_override = str(app.get("url_override") or "").strip().lower()
    has_tls_flag = app.get("has_tls")
    explicit_scheme = str(app.get("scheme") or "").strip().lower()
    is_https = (
        explicit_scheme == "https"
        or bool(has_tls_flag)
        or (has_tls_flag is None and port in (443, 8443))
        or url_override.startswith("https://")
    )
    return "https" if is_https else "http"


def format_host_for_url(host: str) -> str:
    """Bracket bare IPv6 literals for URL formatting while preserving already-bracketed hosts."""
    clean = (host or "").strip()
    if not clean:
        return ""
    if clean.startswith("[") and clean.endswith("]"):
        return clean
    try:
        ip = ipaddress.ip_address(clean.split("%", 1)[0])
        if isinstance(ip, ipaddress.IPv6Address):
            return f"[{clean}]"
    except ValueError:
        pass
    return clean


def build_tls_context(verify_tls: Optional[bool] = None) -> ssl.SSLContext:
    """Build an SSLContext that permits local/self-signed certs unless PORTLY_VERIFY_TLS is enabled."""
    if verify_tls is None:
        verify_tls = os.getenv("PORTLY_VERIFY_TLS", "").strip().lower() in ("1", "true", "yes")
    ctx = ssl.create_default_context()
    if not verify_tls:
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _blocked_health_ip(ip) -> bool:
    if isinstance(ip, ipaddress.IPv6Address):
        mapped = getattr(ip, "ipv4_mapped", None)
        if mapped is not None:
            return _blocked_health_ip(mapped)
    # Loopback is a legitimate health target (::1 is "reserved" in Python's
    # IPv6 special-purpose registry, so exempt loopback explicitly).
    if ip.is_loopback:
        return False
    return ip.is_link_local or ip.is_multicast or ip.is_unspecified or ip.is_reserved or ip in _IPV6_ULA


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Leaves 3xx responses untouched so expected_status can match them and redirects aren't followed."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _is_safe_health_host(host: str) -> bool:
    """Verifies that host does not target cloud metadata or link-local addresses."""
    lower_host = unbracket_host(host).lower()
    if not lower_host:
        return False
    if lower_host in ("169.254.169.254", "metadata.google.internal", "metadata", "instance-data"):
        return False
    try:
        ip = ipaddress.ip_address(lower_host)
        if _blocked_health_ip(ip):
            return False
    except ValueError:
        # DNS name: reject if any record points at link-local/metadata space.
        try:
            for info in socket.getaddrinfo(lower_host, None):
                try:
                    ip = ipaddress.ip_address(info[4][0])
                except ValueError:
                    return False
                if _blocked_health_ip(ip):
                    return False
        except Exception:
            return False
    return True


def check_tcp_port(host: str, port: int, timeout: float = 1.5) -> Tuple[bool, float]:
    """Attempts a TCP connection to host:port and returns (success, latency_ms)."""
    target_host = unbracket_host(host)
    if not _is_safe_health_host(target_host):
        return False, 0.0

    t0 = time.perf_counter()
    try:
        # create_connection resolves both IPv4 and IPv6, unlike an AF_INET-only socket
        sock = socket.create_connection((target_host, port), timeout=timeout)
        latency = (time.perf_counter() - t0) * 1000.0
        sock.close()
        return True, round(latency, 1)
    except Exception:
        return False, 0.0


def check_http_endpoint(
    url: str,
    timeout: float = 2.0,
    expected_status: Optional[str] = None,
    custom_headers: Optional[Dict[str, str]] = None,
    verify_tls: Optional[bool] = None,
) -> Tuple[bool, int, float]:
    """Attempts an HTTP/HTTPS GET request to url and returns (success, status_code, latency_ms)."""
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False, 0, 0.0
    if not _is_safe_health_host(parsed.hostname):
        return False, 403, 0.0

    t0 = time.perf_counter()
    headers = {"User-Agent": "Portly-HealthCheck/1.0"}
    if custom_headers and isinstance(custom_headers, dict):
        headers.update(custom_headers)

    # Parse expected status codes if provided (e.g. "200,204,301,302")
    allowed_codes = set()
    if expected_status:
        for s in str(expected_status).split(","):
            s_clean = s.strip()
            if s_clean.isdigit():
                allowed_codes.add(int(s_clean))

    req = urllib.request.Request(
        url,
        headers=headers
    )
    try:
        handlers: list = [_NoRedirectHandler]
        if parsed.scheme == "https":
            handlers.append(urllib.request.HTTPSHandler(context=build_tls_context(verify_tls)))
        opener = urllib.request.build_opener(*handlers)
        with opener.open(req, timeout=timeout) as response:
            latency = (time.perf_counter() - t0) * 1000.0
            if allowed_codes:
                is_ok = response.status in allowed_codes
            else:
                is_ok = (response.status < 400)
            return is_ok, response.status, round(latency, 1)
    except urllib.error.HTTPError as e:
        latency = (time.perf_counter() - t0) * 1000.0
        if allowed_codes and e.code in allowed_codes:
            return True, e.code, round(latency, 1)
        return False, e.code, round(latency, 1)
    except Exception:
        return False, 0, 0.0


def _resolve_health_host(app: Dict[str, Any]) -> str:
    for key in ("host", "bind"):
        bare = unbracket_host(app.get(key))
        if bare and bare not in _WILDCARD_HOSTS:
            return bare
    return "127.0.0.1"


def check_app_health(app: Dict[str, Any]) -> Dict[str, Any]:
    """Performs appropriate health check for an app, correctly identifying up, degraded, and down states."""
    host = _resolve_health_host(app)
    port = app.get("port")
    health_path = app.get("health_path")
    expected_status = app.get("expected_status")
    custom_headers = app.get("custom_headers")
    url_override = str(app.get("url_override") or "").strip()

    if not port or port <= 0:
        if url_override.lower().startswith(("http://", "https://")):
            ok, code, lat = check_http_endpoint(
                url_override,
                expected_status=expected_status,
                custom_headers=custom_headers,
            )
            if code == 403 and not ok:
                return {"status": "down", "ok": False, "latency_ms": 0.0, "code": 403, "error": "Blocked link-local address"}
            return {"status": "up" if ok else "down", "ok": ok, "latency_ms": lat, "code": code}
        return {"status": "down", "ok": False, "latency_ms": 0.0, "code": 0}

    if not _is_safe_health_host(host):
        return {"status": "down", "ok": False, "latency_ms": 0.0, "code": 403, "error": "Blocked link-local address"}

    scheme = resolve_app_scheme(app)

    # If health_path is configured and valid, HTTP/HTTPS check is decisive
    if health_path and health_path.startswith("/"):
        url_host = format_host_for_url(host)
        probe_url = f"{scheme}://{url_host}:{port}{health_path}"
        ok, code, lat = check_http_endpoint(
            probe_url,
            expected_status=expected_status,
            custom_headers=custom_headers,
        )
        if ok:
            return {"status": "up", "ok": True, "latency_ms": lat, "code": code}

        # HTTP check failed - check if TCP port is reachable to detect 'degraded' vs 'down'
        tcp_ok, tcp_lat = check_tcp_port(host, port)
        if tcp_ok:
            return {
                "status": "degraded",
                "ok": False,
                "latency_ms": lat or tcp_lat,
                "code": code,
                "message": f"TCP port is listening, but {scheme.upper()} health check returned status {code or 'error'}"
            }
        else:
            return {
                "status": "down",
                "ok": False,
                "latency_ms": 0.0,
                "code": code,
                "message": "Service is unreachable"
            }

    # Otherwise fallback to TCP socket check
    tcp_ok, lat = check_tcp_port(host, port)
    return {
        "status": "up" if tcp_ok else "down",
        "ok": tcp_ok,
        "latency_ms": lat,
        "code": 200 if tcp_ok else 0
    }
