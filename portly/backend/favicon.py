"""Automatic Favicon and App Icon Fetcher with SSRF, private network safeguards, and SVG sanitization."""

import hashlib
import ipaddress
import logging
import os
import re
import socket
import time
import urllib.parse
import urllib.request
from typing import Any, Dict, Optional, Tuple, Union

logger = logging.getLogger("portly.favicon")

DEFAULT_FALLBACK_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#8C9EFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="12" cy="12" r="10" stroke="#8C9EFF" fill="#141824" />
  <text x="12" y="16" font-family="system-ui, sans-serif" font-size="12" font-weight="bold" fill="#8C9EFF" text-anchor="middle">{letter}</text>
</svg>"""

BLOCKED_IP_RANGES = [
    ipaddress.ip_network("169.254.0.0/16"),   # Link-local / Cloud metadata (e.g. AWS/GCP 169.254.169.254)
    ipaddress.ip_network("224.0.0.0/4"),     # Multicast
    ipaddress.ip_network("240.0.0.0/4"),     # Reserved
    ipaddress.ip_network("0.0.0.0/8"),       # Current network
    ipaddress.ip_network("fc00::/7"),        # IPv6 ULA (incl. fd00:ec2::254 metadata)
    ipaddress.ip_network("fe80::/10"),       # IPv6 link-local
    ipaddress.ip_network("::/128"),          # Unspecified
]


def is_safe_target_ip(ip_str: str) -> bool:
    """Verifies that an IP is not in a forbidden metadata or multicast range."""
    try:
        ip = ipaddress.ip_address(ip_str)
        for blocked in BLOCKED_IP_RANGES:
            if ip in blocked:
                return False
        return True
    except ValueError:
        return False


def resolve_and_check_host(host: str) -> Tuple[bool, str]:
    """Resolves hostname to IP and verifies that it is safe to probe."""
    if host in ("localhost", "127.0.0.1", "::1"):
        return True, "127.0.0.1"

    try:
        addr_info = socket.getaddrinfo(host, None)
        if not addr_info:
            return False, ""
        # Every record must be safe: urllib may connect to any of them, not
        # just the first (multi-record SSRF bypass).
        for info in addr_info:
            if not is_safe_target_ip(info[4][0]):
                return False, ""
        return True, addr_info[0][4][0]
    except Exception:
        return False, ""


class SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Re-validates SSRF rules on every redirect hop."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urllib.parse.urlparse(newurl)
        if parsed.scheme not in ("http", "https"):
            return None
        safe, _ = resolve_and_check_host(parsed.hostname or "")
        if not safe:
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def sanitize_svg(data: Union[bytes, str]) -> Union[bytes, str]:
    """Strips executable script tags, event handlers, and foreignObject from SVG content."""
    is_str = isinstance(data, str)
    try:
        text = data if is_str else data.decode("utf-8", errors="replace")
        # Strip all script tags including self-closing (<script ... />)
        text = re.sub(r'<script\b[^>]*(\/>|>.*?<\/script>)', '', text, flags=re.DOTALL | re.IGNORECASE)
        # Strip inline event handlers: on*="..." or on*=...
        text = re.sub(r'\bon[a-z0-9_-]+\s*=\s*["\'][^"\']*["\']', '', text, flags=re.IGNORECASE)
        text = re.sub(r'\bon[a-z0-9_-]+\s*=\s*[^\s>]+', '', text, flags=re.IGNORECASE)
        # Strip foreignObject tags
        text = re.sub(r'<foreignObject\b[^>]*(\/>|>.*?<\/foreignObject>)', '', text, flags=re.DOTALL | re.IGNORECASE)
        # Strip javascript: URLs from href and xlink:href
        text = re.sub(r'(?:href|xlink:href)\s*=\s*["\']\s*javascript:[^"\']*["\']', '', text, flags=re.IGNORECASE)
        # Strip animate elements that trigger script execution
        text = re.sub(r'<animate\b[^>]*\bonbegin\s*=[^>]*>', '', text, flags=re.IGNORECASE)
        return text if is_str else text.encode("utf-8")
    except Exception:
        return data


def detect_image_type(data: bytes) -> Optional[str]:
    """Inspects magic bytes to determine image MIME type."""
    if len(data) < 4:
        return None
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\x00\x00\x01\x00") or data.startswith(b"\x00\x00\x02\x00"):
        return "image/x-icon"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"GIF87a") or data.startswith(b"GIF89a"):
        return "image/gif"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    # SVG check
    snippet = data[:512].lower()
    if b"<svg" in snippet:
        return "image/svg+xml"
    return None


def fetch_favicon_from_url(url: str, timeout: float = 1.5, max_bytes: int = 524288) -> Optional[Tuple[bytes, str]]:
    """Safely fetches an image from URL with SSRF safeguards, short timeout, size limit, and SVG sanitization."""
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https"):
        return None

    safe, _ = resolve_and_check_host(parsed.hostname or "")
    if not safe:
        return None

    req = urllib.request.Request(
        url,
        headers={"User-Agent": "Portly-IconFetcher/1.0", "Accept": "image/*, */*"}
    )
    opener = urllib.request.build_opener(SafeRedirectHandler())
    try:
        with opener.open(req, timeout=timeout) as resp:
            if resp.status != 200:
                return None
            data = resp.read(max_bytes + 1)
            if len(data) > max_bytes:
                return None  # Exceeded max size
            mime = detect_image_type(data)
            if mime == "image/svg+xml":
                data = sanitize_svg(data)
                return data, mime
            if mime:
                return data, mime
            # Content-Type header fallback if header claims image
            header_ct = resp.headers.get("Content-Type", "").split(";")[0].strip().lower()
            if header_ct.startswith("image/"):
                if header_ct == "image/svg+xml":
                    data = sanitize_svg(data)
                return data, header_ct
            return None
    except Exception:
        return None


def get_cached_icon(cache_dir: str, app_id: str) -> Optional[Tuple[bytes, str]]:
    """Checks if icon is already cached on disk."""
    safe_name = hashlib.sha256(app_id.encode()).hexdigest()[:24]
    for ext, mime in [
        (".ico", "image/x-icon"),
        (".png", "image/png"),
        (".svg", "image/svg+xml"),
        (".webp", "image/webp"),
        (".jpg", "image/jpeg"),
        (".jpeg", "image/jpeg"),
        (".gif", "image/gif"),
    ]:
        fp = os.path.join(cache_dir, f"{safe_name}{ext}")
        if os.path.isfile(fp):
            try:
                with open(fp, "rb") as f:
                    return f.read(), mime
            except Exception:
                pass
    return None


def save_cached_icon(cache_dir: str, app_id: str, data: bytes, mime: str):
    """Saves icon bytes to disk cache."""
    os.makedirs(cache_dir, exist_ok=True)
    safe_name = hashlib.sha256(app_id.encode()).hexdigest()[:24]
    ext_map = {
        "image/x-icon": ".ico",
        "image/vnd.microsoft.icon": ".ico",
        "image/png": ".png",
        "image/svg+xml": ".svg",
        "image/webp": ".webp",
        "image/jpeg": ".jpg",
        "image/gif": ".gif",
    }
    ext = ext_map.get(mime, ".png")
    fp = os.path.join(cache_dir, f"{safe_name}{ext}")
    try:
        with open(fp, "wb") as f:
            f.write(data)
        none_fp = os.path.join(cache_dir, f"{safe_name}.none")
        if os.path.isfile(none_fp):
            os.remove(none_fp)
    except Exception as e:
        logger.warning(f"Could not cache icon to {fp}: {e}")


def get_fallback_svg(letter: str = "A") -> Tuple[bytes, str]:
    """Generates an aesthetic SVG circle with the app initial."""
    clean_letter = letter.strip()[:1].upper() if letter else "A"
    svg = DEFAULT_FALLBACK_SVG.format(letter=clean_letter)
    return svg.encode("utf-8"), "image/svg+xml"


def fetch_or_generate_app_icon(app: Dict[str, Any], cache_dir: str) -> Tuple[bytes, str]:
    """
    Checks cache -> attempts remote fetch if http/url_override exists -> falls back to letter SVG.
    """
    app_id = app.get("id", "app")
    cached = get_cached_icon(cache_dir, app_id)
    if cached:
        return cached

    # Negative cache: icon-less apps must not be re-probed on every page load
    # (172 apps x 1.5s probes saturate the shared executor).
    safe_name = hashlib.sha256(app_id.encode()).hexdigest()[:24]
    none_fp = os.path.join(cache_dir, f"{safe_name}.none")
    try:
        if os.path.isfile(none_fp) and (time.time() - os.path.getmtime(none_fp)) < 86400:
            app_name = app.get("name") or "A"
            return get_fallback_svg(app_name[0] if app_name else "A")
    except Exception:
        pass

    # If label_icon is direct URL
    label_icon = app.get("label_icon")
    if label_icon and (label_icon.startswith("http://") or label_icon.startswith("https://")):
        res = fetch_favicon_from_url(label_icon)
        if res:
            save_cached_icon(cache_dir, app_id, res[0], res[1])
            return res

    # If app is bound to HTTP port, attempt probing /favicon.ico or root HTML
    port = app.get("port")
    raw_host = (app.get("host") or "").strip()
    bind = (app.get("bind") or "").strip()
    local_binds = ("0.0.0.0", "::", "::1", "127.0.0.1", "localhost", "")
    if raw_host and raw_host.lower().strip("[]") not in local_binds:
        host = raw_host
    elif bind and bind.lower().strip("[]") not in local_binds:
        host = bind
    else:
        host = "127.0.0.1"

    if port and port > 0:
        url_host = f"[{host}]" if ":" in host and not host.startswith("[") else host
        base_url = f"http://{url_host}:{port}"
        # 1. Direct /favicon.ico probe
        fav_url = f"{base_url}/favicon.ico"
        res = fetch_favicon_from_url(fav_url)
        if res:
            save_cached_icon(cache_dir, app_id, res[0], res[1])
            return res

    # Fallback to generated letter icon; record the miss for the negative cache.
    app_name = app.get("name") or "A"
    initial = app_name[0] if app_name else "A"
    svg_data, mime = get_fallback_svg(initial)
    try:
        os.makedirs(cache_dir, exist_ok=True)
        with open(none_fp, "w") as f:
            f.write("")
    except Exception:
        pass
    return svg_data, mime
