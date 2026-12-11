"""Tests for HTTPS/IPv6 health and favicon probing, HTML icon discovery, cache refresh, and TLS cache integrity."""

import asyncio
import base64
import datetime as dt
import hashlib
import os
import socket
import ssl
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest.mock import patch

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from fastapi.testclient import TestClient

from portly.backend import app as app_module
from portly.backend import auth, favicon as favicon_module, health
from portly.backend.discovery import merge as merge_mod
from portly.backend.store import Store


PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


def _create_self_signed_cert(tmp_path):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "127.0.0.1")])
    now = dt.datetime.now(dt.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - dt.timedelta(days=1))
        .not_valid_after(now + dt.timedelta(days=30))
        .add_extension(
            x509.SubjectAlternativeName([x509.DNSName("localhost"), x509.IPAddress(__import__("ipaddress").ip_address("127.0.0.1"))]),
            critical=False,
        )
        .sign(key, hashes.SHA256())
    )
    cert_path = tmp_path / "cert.pem"
    key_path = tmp_path / "key.pem"
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    key_path.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.TraditionalOpenSSL,
            serialization.NoEncryption(),
        )
    )
    return str(cert_path), str(key_path)


class _FaviconHTMLHandler(BaseHTTPRequestHandler):
    html_body = (
        '<html><head><link rel="icon" href="/assets/logo.png"></head>'
        "<body>ok</body></html>"
    ).encode("utf-8")

    def do_GET(self):
        if self.path == "/health":
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.end_headers()
            self.wfile.write(b"OK")
        elif self.path == "/assets/logo.png":
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.end_headers()
            self.wfile.write(PNG_1X1)
        elif self.path in ("/", "/app"):
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(self.html_body)
        else:
            self.send_response(404)
            self.end_headers()

    def log_message(self, format, *args):
        pass


@pytest.fixture()
def https_server(tmp_path):
    cert_file, key_file = _create_self_signed_cert(tmp_path)
    server = HTTPServer(("127.0.0.1", 0), _FaviconHTMLHandler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(certfile=cert_file, keyfile=key_file)
    server.socket = ctx.wrap_socket(server.socket, server_side=True)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield port
    server.shutdown()


@pytest.fixture()
def http_html_server():
    server = HTTPServer(("127.0.0.1", 0), _FaviconHTMLHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield port
    server.shutdown()


class _IPv6HTTPServer(HTTPServer):
    address_family = socket.AF_INET6


# ---------------------------------------------------------------------------
# 1. format_host_for_url & IPv6 handling
# ---------------------------------------------------------------------------


def test_format_host_for_url():
    assert health.format_host_for_url("::1") == "[::1]"
    assert health.format_host_for_url("[::1]") == "[::1]"
    assert health.format_host_for_url("2001:db8::1") == "[2001:db8::1]"
    assert health.format_host_for_url("[2001:db8::1]") == "[2001:db8::1]"
    assert health.format_host_for_url("127.0.0.1") == "127.0.0.1"
    assert health.format_host_for_url("localhost") == "localhost"
    assert health.format_host_for_url("") == ""


def test_resolve_upstream_host_handles_bracketed_wildcard_and_ipv6():
    assert app_module._resolve_upstream_host({"host": "[::]", "bind": "0.0.0.0"}) == "127.0.0.1"
    assert app_module._resolve_upstream_host({"host": "[::]", "bind": "192.168.1.50"}) == "192.168.1.50"
    assert app_module._resolve_upstream_host({"host": "[::1]", "bind": "0.0.0.0"}) == "::1"


def test_ipv6_open_url_and_health_probe_url(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "ipv6.db"))
    store.upsert_custom_app("v6app", "IPv6 App", "::1", 5533)

    with patch.object(merge_mod, "discover_host_ports", return_value=[]), \
         patch.object(merge_mod, "discover_docker_containers", return_value=[]):
        apps, _ = merge_mod.merge_discovered_apps(store)

    v6 = next(a for a in apps if a["id"] == "custom:v6app")
    assert v6["open_url"] == "http://[::1]:5533"

    # Host item bound strictly to ::1 on another port also preserves [::1]
    host_v6 = [{
        "id": "host:v6svc:5534/tcp",
        "source": "host",
        "name": "v6svc",
        "process_name": "v6svc",
        "port": 5534,
        "proto": "tcp",
        "bind": "::1",
        "status": "up",
        "pid": 123,
    }]
    with patch.object(merge_mod, "discover_host_ports", return_value=host_v6), \
         patch.object(merge_mod, "discover_docker_containers", return_value=[]):
        apps2, _ = merge_mod.merge_discovered_apps(store)
    h_v6 = next(a for a in apps2 if a["id"] == "host:v6svc:5534/tcp")
    assert h_v6["open_url"] == "http://[::1]:5534"

    seen_urls = []
    monkeypatch.setattr(
        health,
        "check_http_endpoint",
        lambda url, **kw: (seen_urls.append(url) or True, 200, 1.0),
    )
    res = health.check_app_health({"host": "::1", "port": 5533, "health_path": "/health"})
    assert res["ok"] is True
    assert seen_urls == ["http://[::1]:5533/health"]


def test_ipv6_live_health_check():
    try:
        server = _IPv6HTTPServer(("::1", 0), _FaviconHTMLHandler)
    except OSError:
        pytest.skip("IPv6 loopback not available")
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        res = health.check_app_health({"host": "::1", "port": port, "health_path": "/health"})
        assert res["status"] == "up"
        assert res["ok"] is True
        assert res["code"] == 200
    finally:
        server.shutdown()


# ---------------------------------------------------------------------------
# 2. HTTPS open_url & health checks (self-signed + SSRF preserved)
# ---------------------------------------------------------------------------


def test_tls_apps_emit_https_open_url(tmp_path):
    store = Store(str(tmp_path / "tls_url.db"))
    store.upsert_custom_app("tls443", "TLS 443", "192.168.1.20", 443)
    store.upsert_custom_app("tlsv6", "TLS v6", "::1", 8443)

    docker_tls = [{
        "id": "docker:caddy:9443/tcp",
        "source": "docker",
        "name": "caddy",
        "port": 9443,
        "proto": "tcp",
        "bind": "0.0.0.0",
        "status": "up",
        "has_tls": True,
    }]

    with patch.object(merge_mod, "discover_host_ports", return_value=[]), \
         patch.object(merge_mod, "discover_docker_containers", return_value=docker_tls):
        apps, _ = merge_mod.merge_discovered_apps(store)

    by_id = {a["id"]: a for a in apps}
    assert by_id["custom:tls443"]["open_url"] == "https://192.168.1.20:443"
    assert by_id["custom:tlsv6"]["open_url"] == "https://[::1]:8443"
    assert by_id["docker:caddy:9443/tcp"]["open_url"] == "https://localhost:9443"


def test_health_probes_https_with_has_tls_or_url_override(https_server, monkeypatch):
    # Live self-signed HTTPS check via has_tls=True
    res_tls = health.check_app_health({
        "host": "127.0.0.1",
        "port": https_server,
        "has_tls": True,
        "health_path": "/health",
    })
    assert res_tls["status"] == "up"
    assert res_tls["ok"] is True
    assert res_tls["code"] == 200

    # Live self-signed HTTPS check via url_override="https://..."
    res_override = health.check_app_health({
        "host": "127.0.0.1",
        "port": https_server,
        "url_override": f"https://127.0.0.1:{https_server}",
        "health_path": "/health",
    })
    assert res_override["status"] == "up"
    assert res_override["ok"] is True
    assert res_override["code"] == 200

    # Live self-signed HTTPS check via scheme="https"
    res_scheme = health.check_app_health({
        "host": "127.0.0.1",
        "port": https_server,
        "scheme": "https",
        "health_path": "/health",
    })
    assert res_scheme["status"] == "up"
    assert res_scheme["ok"] is True

    # Explicit PORTLY_VERIFY_TLS=1 verifies certificates and rejects self-signed certs
    monkeypatch.setenv("PORTLY_VERIFY_TLS", "1")
    ok_strict, _, _ = health.check_http_endpoint(f"https://127.0.0.1:{https_server}/health")
    assert ok_strict is False
    monkeypatch.delenv("PORTLY_VERIFY_TLS", raising=False)

    # SSRF protection must remain intact for https:// and url_override
    ok_meta, code_meta, _ = health.check_http_endpoint("https://169.254.169.254/latest/meta-data")
    assert ok_meta is False
    assert code_meta == 403

    res_ssrf = health.check_app_health({
        "host": "169.254.169.254",
        "port": 443,
        "has_tls": True,
        "health_path": "/latest",
    })
    assert res_ssrf["ok"] is False
    assert res_ssrf["code"] == 403


# ---------------------------------------------------------------------------
# 3. Smart Favicons: HTML <link rel="icon">, url_override, icon, invalidation
# ---------------------------------------------------------------------------


def test_favicon_discovers_html_link_icon_and_invalidate_removes_none(http_html_server, https_server, tmp_path):
    icons_dir = str(tmp_path / "icons")
    app_id = "custom:html-icon"
    safe_name = hashlib.sha256(app_id.encode()).hexdigest()[:24]
    none_fp = os.path.join(icons_dir, f"{safe_name}.none")
    os.makedirs(icons_dir, exist_ok=True)
    with open(none_fp, "w") as f:
        f.write("")

    # While .none cache exists, fallback SVG is returned without probing
    svg_data, svg_mime = favicon_module.fetch_or_generate_app_icon(
        {"id": app_id, "name": "Demo", "host": "127.0.0.1", "port": http_html_server},
        icons_dir,
    )
    assert svg_mime == "image/svg+xml"
    assert os.path.isfile(none_fp)

    # invalidate_favicon_cache removes .none cache
    removed = favicon_module.invalidate_favicon_cache(app_id, cache_dir=icons_dir)
    assert removed >= 1
    assert not os.path.exists(none_fp)

    # Now HTML <link rel="icon" href="/assets/logo.png"> is discovered and cached
    data, mime = favicon_module.fetch_or_generate_app_icon(
        {"id": app_id, "name": "Demo", "host": "127.0.0.1", "port": http_html_server},
        icons_dir,
    )
    assert mime == "image/png"
    assert data == PNG_1X1

    # Also works over HTTPS self-signed via url_override
    https_app_id = "custom:https-override"
    data_tls, mime_tls = favicon_module.fetch_or_generate_app_icon(
        {
            "id": https_app_id,
            "name": "TLS App",
            "host": "127.0.0.1",
            "port": 1,  # intentionally unused when url_override succeeds
            "url_override": f"https://127.0.0.1:{https_server}/app",
        },
        icons_dir,
    )
    assert mime_tls == "image/png"
    assert data_tls == PNG_1X1


def test_favicon_honors_icon_override_and_blocks_ssrf(https_server, tmp_path, monkeypatch):
    icons_dir = str(tmp_path / "icons2")

    # Direct URL icon override
    data, mime = favicon_module.fetch_or_generate_app_icon(
        {
            "id": "custom:icon-url",
            "name": "Override",
            "icon": f"https://127.0.0.1:{https_server}/assets/logo.png",
            "port": 0,
        },
        icons_dir,
    )
    assert mime == "image/png"
    assert data == PNG_1X1

    # Sanitized data:image/svg+xml icon override
    svg_payload = "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script><circle cx='5' cy='5' r='4'/></svg>"
    svg_b64 = base64.b64encode(svg_payload.encode("utf-8")).decode("ascii")
    svg_out, svg_mime = favicon_module.fetch_or_generate_app_icon(
        {
            "id": "custom:icon-svg-data",
            "name": "SVG Data",
            "icon": f"data:image/svg+xml;base64,{svg_b64}",
            "port": 0,
        },
        icons_dir,
    )
    assert svg_mime == "image/svg+xml"
    assert b"<script" not in svg_out.lower()
    assert b"<circle" in svg_out

    # Plain icon name falls through gracefully to fallback SVG when no HTTP port exists
    plain_out, plain_mime = favicon_module.fetch_or_generate_app_icon(
        {
            "id": "custom:icon-name",
            "name": "Rocket",
            "icon": "rocket",
            "port": 0,
        },
        icons_dir,
    )
    assert plain_mime == "image/svg+xml"
    assert b"<svg" in plain_out

    # Single-arg invalidate_favicon_cache respects PORTLY_DATA_DIR
    monkeypatch.setenv("PORTLY_DATA_DIR", str(tmp_path / "default_data"))
    default_icons = tmp_path / "default_data" / "icons"
    default_icons.mkdir(parents=True, exist_ok=True)
    demo_hash = hashlib.sha256(b"custom:single-arg").hexdigest()[:24]
    (default_icons / f"{demo_hash}.none").write_text("")
    assert favicon_module.invalidate_favicon_cache("custom:single-arg") == 1
    assert not (default_icons / f"{demo_hash}.none").exists()

    # IPv6 ::1 app probes bracketed [::1] URL
    probed_v6 = []
    monkeypatch.setattr(favicon_module, "fetch_favicon_from_url", lambda u, **k: (probed_v6.append(u) or None))
    monkeypatch.setattr(favicon_module, "_probe_page_for_icon", lambda u, **k: None)
    favicon_module.fetch_or_generate_app_icon(
        {"id": "custom:v6-fav", "name": "V6", "host": "::1", "port": 8443, "has_tls": True},
        icons_dir,
    )
    assert probed_v6 == ["https://[::1]:8443/favicon.ico"]

    # SSRF in url_override / icon must not fetch metadata IP
    ssrf_data, ssrf_mime = favicon_module.fetch_or_generate_app_icon(
        {
            "id": "custom:ssrf",
            "name": "Bad",
            "icon": "http://169.254.169.254/latest/meta-data",
            "url_override": "https://169.254.169.254/latest/meta-data",
            "port": 0,
        },
        icons_dir,
    )
    assert ssrf_mime == "image/svg+xml"
    assert b"<svg" in ssrf_data


def test_extract_icon_urls_from_html_variants():
    html = """
    <html><head>
      <link rel="apple-touch-icon" href="/apple.png">
      <link rel="shortcut icon" href="static/short.ico">
      <link href="/assets/logo.png" rel="icon">
    </head></html>
    """
    urls = favicon_module.extract_icon_urls_from_html(html, "https://[::1]:8443/app/")
    assert urls[0] == "https://[::1]:8443/assets/logo.png"
    assert "https://[::1]:8443/app/static/short.ico" in urls
    assert "https://[::1]:8443/apple.png" in urls


# ---------------------------------------------------------------------------
# 4. POST /api/apps/{app_id}/favicon/refresh endpoint
# ---------------------------------------------------------------------------


def test_favicon_refresh_endpoint_auth_csrf_and_clears_cache(tmp_path, monkeypatch):
    test_store = Store(str(tmp_path / "fav_api.db"))
    orig_store = app_module.store
    orig_data_dir = app_module.DEFAULT_DATA_DIR
    app_module.store = test_store
    app_module.DEFAULT_DATA_DIR = str(tmp_path)

    app_id = "custom:refresh-demo"
    icons_dir = tmp_path / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)
    safe_name = hashlib.sha256(app_id.encode()).hexdigest()[:24]
    none_fp = icons_dir / f"{safe_name}.none"
    png_fp = icons_dir / f"{safe_name}.png"
    none_fp.write_text("")
    png_fp.write_bytes(PNG_1X1)

    try:
        client = TestClient(app_module.app)

        # Auth check when users exist
        monkeypatch.setattr(test_store, "get_user_count", lambda: 2)
        assert client.post(f"/api/apps/{app_id}/favicon/refresh").status_code == 401

        viewer_tok = auth.create_session("v1", "viewer", role="viewer")
        admin_tok = auth.create_session("a1", "admin", role="admin")

        client.cookies.set("portly_session", viewer_tok)
        assert client.post(f"/api/apps/{app_id}/favicon/refresh").status_code == 403

        # CSRF check on cross-site Origin
        client.cookies.set("portly_session", admin_tok)
        csrf_res = client.post(
            f"/api/apps/{app_id}/favicon/refresh",
            headers={"Origin": "https://evil.example"},
        )
        assert csrf_res.status_code == 403

        # CSRF check outside PORTLY_TESTING when Origin/Referer omitted
        monkeypatch.setenv("PORTLY_TESTING", "0")
        csrf_missing = client.post(f"/api/apps/{app_id}/favicon/refresh")
        assert csrf_missing.status_code == 403
        monkeypatch.setenv("PORTLY_TESTING", "1")

        # Authorized admin request succeeds and removes cached files
        ok_res = client.post(
            f"/api/apps/{app_id}/favicon/refresh",
            headers={"Origin": "http://testserver"},
        )
        assert ok_res.status_code == 200
        body = ok_res.json()
        assert body["status"] == "ok"
        assert body["cleared"] >= 1
        assert not none_fp.exists()
        assert not png_fp.exists()
    finally:
        app_module.store = orig_store
        app_module.DEFAULT_DATA_DIR = orig_data_dir


# ---------------------------------------------------------------------------
# 5. TLS integrity & background poller caching without blocking discovery
# ---------------------------------------------------------------------------


def test_tls_fields_omitted_until_inspected_and_populated_by_poller(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "tls_cache.db"))
    store.upsert_custom_app("sec", "Secure App", "127.0.0.1", 8443)
    merge_mod.clear_tls_cache()

    try:
        with patch.object(merge_mod, "discover_host_ports", return_value=[]), \
             patch.object(merge_mod, "discover_docker_containers", return_value=[]):
            apps, _ = merge_mod.merge_discovered_apps(store)

        sec = next(a for a in apps if a["id"] == "custom:sec")
        assert sec["has_tls"] is True
        assert sec.get("tls_days_remaining") is None
        assert sec.get("tls_expired") is None
        assert "tls_days_remaining" not in sec
        assert "tls_expired" not in sec

        # Simulated failed / non-TLS inspection must never fake 0 or False
        merge_mod.update_tls_cache("custom:sec", {"is_tls": False, "error": "refused", "days_remaining": None, "expired": False})
        with patch.object(merge_mod, "discover_host_ports", return_value=[]), \
             patch.object(merge_mod, "discover_docker_containers", return_value=[]):
            apps_err, _ = merge_mod.merge_discovered_apps(store)
        sec_err = next(a for a in apps_err if a["id"] == "custom:sec")
        assert "tls_days_remaining" not in sec_err
        assert "tls_expired" not in sec_err

        # Background poller tick caches real inspected TLS info without blocking discovery
        orig_store = app_module.store
        orig_cached = list(app_module._cached_apps)
        app_module.store = store
        app_module._cached_apps = apps
        monkeypatch.setattr(health, "check_app_health", lambda ca: {"ok": True, "latency_ms": 1.2, "status": "up"})
        monkeypatch.setattr(app_module, "check_app_health", lambda ca: {"ok": True, "latency_ms": 1.2, "status": "up"})
        monkeypatch.setattr(
            app_module.tls_inspector,
            "inspect_tls_certificate",
            lambda host, port, timeout=2.0: {
                "is_tls": True,
                "error": None,
                "days_remaining": 42,
                "expired": False,
            },
        )
        try:
            asyncio.run(app_module.poll_health_and_tls_once({}, {}))
        finally:
            app_module.store = orig_store
            app_module._cached_apps = orig_cached

        with patch.object(merge_mod, "discover_host_ports", return_value=[]), \
             patch.object(merge_mod, "discover_docker_containers", return_value=[]):
            apps_cached, _ = merge_mod.merge_discovered_apps(store)
        sec_cached = next(a for a in apps_cached if a["id"] == "custom:sec")
        assert sec_cached["tls_days_remaining"] == 42
        assert sec_cached["tls_expired"] is False
    finally:
        merge_mod.clear_tls_cache()


def test_ipv4_mapped_ipv6_ssrf_blocked_in_health_and_favicon():
    # Blocked link-local / metadata IPv4-mapped IPv6
    assert health._is_safe_health_host("::ffff:169.254.169.254") is False
    assert health._is_safe_health_host("[::ffff:169.254.169.254]") is False
    ok, code, _ = health.check_http_endpoint("http://[::ffff:169.254.169.254]/latest/meta-data")
    assert ok is False
    assert code == 403

    assert favicon_module.is_safe_target_ip("::ffff:169.254.169.254") is False
    assert favicon_module.is_safe_target_ip("[::ffff:169.254.169.254]") is False
    assert favicon_module.resolve_and_check_host("::ffff:169.254.169.254")[0] is False
    assert favicon_module.fetch_favicon_from_url("http://[::ffff:169.254.169.254]/favicon.ico") is None

    # Legitimate IPv4-mapped IPv6 loopback remains allowed
    assert health._is_safe_health_host("::ffff:127.0.0.1") is True
    assert favicon_module.is_safe_target_ip("::ffff:127.0.0.1") is True


def test_tls_endpoint_blocks_ssrf_targets(tmp_path, monkeypatch):
    test_store = Store(str(tmp_path / "tls_ssrf.db"))
    test_store.upsert_custom_app("meta1", "Metadata v4", "169.254.169.254", 443)
    test_store.upsert_custom_app("meta2", "Metadata v6-mapped", "[::ffff:169.254.169.254]", 443)

    orig_store = app_module.store
    orig_cached = list(app_module._cached_apps)
    app_module.store = test_store
    app_module._cached_apps = []

    tls_called = []
    monkeypatch.setattr(
        app_module.tls_inspector,
        "inspect_tls_certificate",
        lambda *a, **k: tls_called.append(a) or {},
    )

    try:
        client = TestClient(app_module.app)
        res_v4 = client.get("/api/apps/custom:meta1/tls")
        assert res_v4.status_code == 400
        res_v6 = client.get("/api/apps/custom:meta2/tls")
        assert res_v6.status_code == 400
        assert tls_called == []
    finally:
        app_module.store = orig_store
        app_module._cached_apps = orig_cached
