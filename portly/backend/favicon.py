"""Automatic Favicon and App Icon Fetcher with SSRF, private network safeguards, and SVG sanitization."""

import asyncio
import base64
from concurrent.futures import Future, ThreadPoolExecutor
import hashlib
from html.parser import HTMLParser
import ipaddress
import logging
import os
import re
import socket
import threading
import time
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple, Union

from portly.backend.health import build_tls_context, format_host_for_url, resolve_app_scheme, unbracket_host
from portly.backend.store import DEFAULT_DATA_DIR

logger = logging.getLogger("portly.favicon")

_FAVICON_MAX_WORKERS = 4
_favicon_executor: Optional[ThreadPoolExecutor] = None
_favicon_executor_lock = threading.Lock()
_inflight_probes: Dict[Tuple[str, str], Future] = {}
_inflight_lock = threading.Lock()


def get_favicon_executor() -> ThreadPoolExecutor:
    """Return the dedicated bounded ThreadPoolExecutor(max_workers=4) for favicon probes."""
    global _favicon_executor
    with _favicon_executor_lock:
        if _favicon_executor is None:
            _favicon_executor = ThreadPoolExecutor(
                max_workers=_FAVICON_MAX_WORKERS,
                thread_name_prefix="portly-favicon",
            )
        return _favicon_executor


def shutdown_favicon_executor() -> None:
    """Release the dedicated favicon executor on application shutdown."""
    global _favicon_executor
    with _favicon_executor_lock:
        if _favicon_executor is not None:
            _favicon_executor.shutdown(wait=False, cancel_futures=True)
            _favicon_executor = None


def _clear_inflight_probe(key: Tuple[str, str], fut: Future) -> None:
    with _inflight_lock:
        if _inflight_probes.get(key) is fut:
            _inflight_probes.pop(key, None)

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

_BLOCKED_HOSTNAMES = ("169.254.169.254", "metadata.google.internal", "metadata", "instance-data")
_CACHE_EXTENSIONS = (".ico", ".png", ".svg", ".webp", ".jpg", ".jpeg", ".gif")
_ALLOWED_DATA_IMAGE_SUBTYPES = {
    "png": "image/png",
    "x-icon": "image/x-icon",
    "vnd.microsoft.icon": "image/x-icon",
    "jpeg": "image/jpeg",
    "jpg": "image/jpeg",
    "gif": "image/gif",
    "webp": "image/webp",
    "svg+xml": "image/svg+xml",
}


def is_safe_target_ip(ip_str: str) -> bool:
    """Verifies that an IP is not in a forbidden metadata or multicast range."""
    try:
        clean = unbracket_host(ip_str).split("%", 1)[0]
        ip = ipaddress.ip_address(clean)
        if isinstance(ip, ipaddress.IPv6Address):
            mapped = getattr(ip, "ipv4_mapped", None)
            if mapped is not None:
                ip = mapped
        for blocked in BLOCKED_IP_RANGES:
            if ip in blocked:
                return False
        return True
    except ValueError:
        return False


def resolve_and_check_host(host: str) -> Tuple[bool, str]:
    """Resolves hostname to IP and verifies that it is safe to probe."""
    clean_host = unbracket_host(host).lower()
    if not clean_host or clean_host in _BLOCKED_HOSTNAMES:
        return False, ""
    if clean_host in ("localhost", "127.0.0.1", "::1"):
        return True, "::1" if clean_host == "::1" else "127.0.0.1"

    try:
        ipaddress.ip_address(clean_host.split("%", 1)[0])
        return (True, clean_host) if is_safe_target_ip(clean_host) else (False, "")
    except ValueError:
        pass

    try:
        addr_info = socket.getaddrinfo(clean_host, None)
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


def _build_safe_opener(verify_tls: Optional[bool] = None) -> urllib.request.OpenerDirector:
    return urllib.request.build_opener(
        SafeRedirectHandler(),
        urllib.request.HTTPSHandler(context=build_tls_context(verify_tls)),
    )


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


def _decode_data_image_uri(uri: str, max_bytes: int = 524288) -> Optional[Tuple[bytes, str]]:
    """Safely decodes a data:image/* URI, enforcing MIME allowlist, size limit, and SVG sanitization."""
    match = re.match(r"^data:image/([a-z0-9.+-]+)((?:;[^,]+)*),(.*)$", uri.strip(), re.IGNORECASE | re.DOTALL)
    if not match:
        return None
    subtype = match.group(1).lower()
    params = (match.group(2) or "").lower()
    payload = match.group(3)
    declared_mime = _ALLOWED_DATA_IMAGE_SUBTYPES.get(subtype)
    if not declared_mime:
        return None
    try:
        if ";base64" in params:
            raw = base64.b64decode(payload, validate=True)
        else:
            raw = urllib.parse.unquote_to_bytes(payload)
    except Exception:
        return None
    if not raw or len(raw) > max_bytes:
        return None
    detected = detect_image_type(raw)
    if declared_mime == "image/svg+xml" or detected == "image/svg+xml":
        return sanitize_svg(raw), "image/svg+xml"
    if detected:
        return raw, detected
    return None


class _IconLinkParser(HTMLParser):
    """Extracts candidate favicon <link> tags ordered by icon specificity."""

    def __init__(self):
        super().__init__()
        self.base_href: Optional[str] = None
        self.candidates: List[Tuple[int, str]] = []

    def handle_starttag(self, tag: str, attrs):
        tag_lower = tag.lower()
        attr_map = {k.lower(): (v or "").strip() for k, v in attrs if k}
        if tag_lower == "base" and self.base_href is None:
            href = attr_map.get("href", "")
            if href:
                self.base_href = href
            return
        if tag_lower != "link":
            return
        href = attr_map.get("href", "")
        rel = attr_map.get("rel", "")
        if not href or not rel:
            return
        tokens = set(rel.lower().split())
        if "icon" in tokens and "shortcut" not in tokens:
            tier = 0
        elif "shortcut" in tokens and "icon" in tokens:
            tier = 1
        elif "apple-touch-icon" in tokens or "apple-touch-icon-precomposed" in tokens:
            tier = 2
        else:
            return
        self.candidates.append((tier, href))


def extract_icon_urls_from_html(html: str, base_url: str) -> List[str]:
    """Parses HTML for icon <link> tags and resolves URLs against base_url."""
    parser = _IconLinkParser()
    try:
        parser.feed(html)
        parser.close()
    except Exception:
        pass

    effective_base = base_url
    if parser.base_href:
        effective_base = urllib.parse.urljoin(base_url, parser.base_href)

    urls: List[str] = []
    seen = set()
    for _, href in sorted(parser.candidates, key=lambda item: item[0]):
        if href.lower().startswith("data:image/"):
            resolved = href
        else:
            resolved = urllib.parse.urljoin(effective_base, href)
            parsed = urllib.parse.urlparse(resolved)
            if parsed.scheme not in ("http", "https"):
                continue
        if resolved not in seen:
            seen.add(resolved)
            urls.append(resolved)
    return urls


def fetch_favicon_from_url(
    url: str,
    timeout: float = 1.5,
    max_bytes: int = 524288,
    verify_tls: Optional[bool] = None,
) -> Optional[Tuple[bytes, str]]:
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
    opener = _build_safe_opener(verify_tls)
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


def _fetch_html_page(
    url: str,
    timeout: float = 1.0,
    max_bytes: int = 262144,
    verify_tls: Optional[bool] = None,
) -> Optional[Tuple[str, str]]:
    """Safely fetches HTML document from url with SSRF and size guards."""
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https"):
        return None
    safe, _ = resolve_and_check_host(parsed.hostname or "")
    if not safe:
        return None

    req = urllib.request.Request(
        url,
        headers={"User-Agent": "Portly-IconFetcher/1.0", "Accept": "text/html,application/xhtml+xml,*/*"},
    )
    opener = _build_safe_opener(verify_tls)
    try:
        with opener.open(req, timeout=timeout) as resp:
            if resp.status != 200:
                return None
            ct_header = resp.headers.get("Content-Type", "")
            ct_type = ct_header.split(";")[0].strip().lower()
            if ct_type and ct_type not in ("text/html", "application/xhtml+xml"):
                return None
            raw = resp.read(max_bytes)
            if not ct_type and not raw.lstrip().startswith(b"<"):
                return None
            charset = "utf-8"
            m = re.search(r"charset=([a-zA-Z0-9_-]+)", ct_header, re.IGNORECASE)
            if m:
                charset = m.group(1)
            try:
                html_text = raw.decode(charset, errors="replace")
            except LookupError:
                html_text = raw.decode("utf-8", errors="replace")
            return html_text, resp.geturl() or url
    except Exception:
        return None


def _probe_page_for_icon(page_url: str, max_bytes: int = 524288) -> Optional[Tuple[bytes, str]]:
    """Fetch HTML at page_url and attempt downloading discovered <link rel='icon'> candidates."""
    fetched = _fetch_html_page(page_url)
    if not fetched:
        return None
    html_text, final_url = fetched
    for candidate in extract_icon_urls_from_html(html_text, final_url)[:4]:
        if candidate.lower().startswith("data:image/"):
            res = _decode_data_image_uri(candidate, max_bytes=max_bytes)
        else:
            res = fetch_favicon_from_url(candidate, max_bytes=max_bytes)
        if res:
            return res
    return None


def _default_icons_dir() -> str:
    return os.path.join(os.getenv("PORTLY_DATA_DIR") or DEFAULT_DATA_DIR, "icons")


def invalidate_favicon_cache(app_id: str, cache_dir: Optional[str] = None) -> int:
    """Remove cached icon and .none negative-cache files for app_id."""
    target_dir = cache_dir or _default_icons_dir()
    key = (os.path.abspath(target_dir), app_id)
    with _inflight_lock:
        _inflight_probes.pop(key, None)
    safe_name = hashlib.sha256(app_id.encode()).hexdigest()[:24]
    removed = 0
    for ext in (".none", *_CACHE_EXTENSIONS):
        fp = os.path.join(target_dir, f"{safe_name}{ext}")
        if os.path.isfile(fp):
            try:
                os.remove(fp)
                removed += 1
            except Exception as e:
                logger.warning(f"Could not remove cached favicon {fp}: {e}")
    return removed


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


def _probe_and_cache_app_icon(app: Dict[str, Any], cache_dir: str, none_fp: str) -> Tuple[bytes, str]:
    """Execute the blocking icon probe sequence once and persist result or negative-cache marker."""
    app_id = app.get("id", "app")
    cached = get_cached_icon(cache_dir, app_id)
    if cached:
        return cached

    # Honor explicit icon override (user icon or Docker label_icon) if URL or data:image URI
    icon_override = (app.get("icon") or app.get("label_icon") or "").strip()
    if icon_override:
        if icon_override.lower().startswith(("http://", "https://")):
            res = fetch_favicon_from_url(icon_override)
            if res:
                save_cached_icon(cache_dir, app_id, res[0], res[1])
                return res
        elif icon_override.lower().startswith("data:image/"):
            res = _decode_data_image_uri(icon_override)
            if res:
                save_cached_icon(cache_dir, app_id, res[0], res[1])
                return res

    # Probe url_override if set (supports HTTPS and HTML <link> discovery, SSRF-safe)
    url_override = (app.get("url_override") or "").strip()
    if url_override.lower().startswith(("http://", "https://")):
        parsed = urllib.parse.urlparse(url_override)
        if parsed.scheme in ("http", "https") and parsed.netloc:
            origin = f"{parsed.scheme}://{parsed.netloc}"
            res = fetch_favicon_from_url(f"{origin}/favicon.ico")
            if res:
                save_cached_icon(cache_dir, app_id, res[0], res[1])
                return res
            res = _probe_page_for_icon(url_override)
            if res:
                save_cached_icon(cache_dir, app_id, res[0], res[1])
                return res
            if parsed.path not in ("", "/"):
                res = _probe_page_for_icon(f"{origin}/")
                if res:
                    save_cached_icon(cache_dir, app_id, res[0], res[1])
                    return res

    # Probe host:port over HTTP or HTTPS (/favicon.ico, then HTML <link rel="icon">)
    port = app.get("port")
    raw_host = (app.get("host") or "").strip()
    bind = (app.get("bind") or "").strip()
    wildcards = ("0.0.0.0", "::", "", "none")
    if raw_host and raw_host.lower().strip("[]") not in wildcards:
        host = raw_host
    elif bind and bind.lower().strip("[]") not in wildcards:
        host = bind
    else:
        host = "127.0.0.1"

    if port and port > 0:
        url_host = format_host_for_url(host)
        scheme = resolve_app_scheme(app)
        base_url = f"{scheme}://{url_host}:{port}"

        # 1. Direct /favicon.ico probe
        res = fetch_favicon_from_url(f"{base_url}/favicon.ico")
        if res:
            save_cached_icon(cache_dir, app_id, res[0], res[1])
            return res

        # 2. Root HTML <link rel="icon"> discovery
        res = _probe_page_for_icon(f"{base_url}/")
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


def _check_cached_or_none(app: Dict[str, Any], cache_dir: str) -> Tuple[Optional[Tuple[bytes, str]], str]:
    """Return (cached_or_fallback, none_fp) without triggering any network probe."""
    app_id = app.get("id", "app")
    cached = get_cached_icon(cache_dir, app_id)
    safe_name = hashlib.sha256(app_id.encode()).hexdigest()[:24]
    none_fp = os.path.join(cache_dir, f"{safe_name}.none")
    if cached:
        return cached, none_fp
    # Negative cache: icon-less apps must not be re-probed on every page load.
    try:
        if os.path.isfile(none_fp) and (time.time() - os.path.getmtime(none_fp)) < 86400:
            app_name = app.get("name") or "A"
            return get_fallback_svg(app_name[0] if app_name else "A"), none_fp
    except Exception:
        pass
    return None, none_fp


def _get_or_start_probe_future(
    app: Dict[str, Any],
    cache_dir: str,
) -> Tuple[Optional[Tuple[bytes, str]], Optional[Future]]:
    cached, none_fp = _check_cached_or_none(app, cache_dir)
    if cached is not None:
        return cached, None

    app_id = app.get("id", "app")
    key = (os.path.abspath(cache_dir), app_id)
    with _inflight_lock:
        existing = _inflight_probes.get(key)
        if existing is not None and not existing.done():
            return None, existing
        fut = get_favicon_executor().submit(_probe_and_cache_app_icon, app, cache_dir, none_fp)
        _inflight_probes[key] = fut
    fut.add_done_callback(lambda f, k=key: _clear_inflight_probe(k, f))
    return None, fut


def fetch_or_generate_app_icon(app: Dict[str, Any], cache_dir: str) -> Tuple[bytes, str]:
    """
    Checks cache -> icon override -> url_override -> host/port (/favicon.ico and HTML <link>) -> fallback SVG.
    Deduplicates concurrent probes per app_id onto a bounded favicon executor.
    """
    if threading.current_thread().name.startswith("portly-favicon"):
        cached, none_fp = _check_cached_or_none(app, cache_dir)
        if cached is not None:
            return cached
        return _probe_and_cache_app_icon(app, cache_dir, none_fp)

    cached, fut = _get_or_start_probe_future(app, cache_dir)
    if cached is not None:
        return cached
    assert fut is not None
    return fut.result()


async def fetch_or_generate_app_icon_async(app: Dict[str, Any], cache_dir: str) -> Tuple[bytes, str]:
    """Async entrypoint for FastAPI routes; never occupies the default asyncio thread pool during probes."""
    cached, fut = await asyncio.to_thread(_get_or_start_probe_future, app, cache_dir)
    if cached is not None:
        return cached
    assert fut is not None
    wrapped = asyncio.wrap_future(fut)
    try:
        return await asyncio.shield(wrapped)
    except asyncio.CancelledError:
        # Consume late exceptions on the unawaited wrapper after a client disconnect.
        wrapped.add_done_callback(lambda f: None if f.cancelled() else f.exception())
        raise
