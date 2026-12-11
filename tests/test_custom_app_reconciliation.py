"""Tests for custom app reconciliation, remote host preservation, and masked env secret protection."""

from unittest.mock import patch
import pytest
from fastapi.testclient import TestClient

from portly.backend import app as app_module, favicon as favicon_module
from portly.backend.discovery import merge as merge_mod
from portly.backend.store import Store


def test_local_custom_app_reconciles_with_host_listener_no_conflict(tmp_path):
    store = Store(str(tmp_path / "local_recon.db"))
    store.upsert_custom_app("myapp", "My App", "127.0.0.1", 8000)

    host_items = [{
        "id": "host:node:8000/tcp",
        "source": "host",
        "name": "node",
        "process_name": "node",
        "port": 8000,
        "proto": "tcp",
        "bind": "127.0.0.1",
        "status": "up",
        "pid": 4242,
        "cpu_percent": 1.5,
        "ram_mb": 64.0,
        "uptime_sec": 120,
        "stats_age_sec": 0.0,
    }]

    with patch.object(merge_mod, "discover_host_ports", return_value=host_items), \
         patch.object(merge_mod, "discover_docker_containers", return_value=[]):
        merged, conflicts = merge_mod.merge_discovered_apps(store)

    assert len(conflicts) == 0
    assert [a["id"] for a in merged] == ["custom:myapp"]
    assert merged[0]["status"] == "up"
    assert merged[0]["pid"] == 4242
    assert merged[0]["cpu_percent"] == 1.5
    assert merged[0]["ram_mb"] == 64.0
    assert merged[0]["uptime_sec"] == 120
    assert merged[0]["stats_age_sec"] == 0.0


@pytest.mark.parametrize("local_host", ["localhost", "127.0.0.1", "::1", "0.0.0.0", ""])
def test_local_custom_app_variants_reconcile_with_wildcard_listener(tmp_path, local_host):
    store = Store(str(tmp_path / "local_var.db"))
    store.upsert_custom_app("localvar", "Local Var", local_host, 8005)

    host_items = [{
        "id": "host:uvicorn:8005/tcp",
        "source": "host",
        "name": "uvicorn",
        "process_name": "uvicorn",
        "port": 8005,
        "proto": "tcp",
        "bind": "0.0.0.0",
        "status": "up",
        "pid": 5151,
        "cpu_percent": 2.0,
        "ram_mb": 32.0,
        "uptime_sec": 60,
        "stats_age_sec": 0.5,
    }]

    with patch.object(merge_mod, "discover_host_ports", return_value=host_items), \
         patch.object(merge_mod, "discover_docker_containers", return_value=[]):
        merged, conflicts = merge_mod.merge_discovered_apps(store)

    assert len(conflicts) == 0
    assert [a["id"] for a in merged] == ["custom:localvar"]
    assert merged[0]["status"] == "up"
    assert merged[0]["pid"] == 5151
    assert merged[0]["cpu_percent"] == 2.0
    assert merged[0]["ram_mb"] == 32.0
    assert merged[0]["uptime_sec"] == 60
    assert merged[0]["stats_age_sec"] == 0.5


def test_remote_custom_app_keeps_remote_host_and_does_not_conflict_local(tmp_path):
    store = Store(str(tmp_path / "remote.db"))
    store.upsert_custom_app("nas", "NAS UI", "192.168.1.50", 8080)

    host_items = [{
        "id": "host:caddy:8080/tcp",
        "source": "host",
        "name": "caddy",
        "process_name": "caddy",
        "port": 8080,
        "proto": "tcp",
        "bind": "0.0.0.0",
        "status": "up",
        "pid": 7777,
    }]

    with patch.object(merge_mod, "discover_host_ports", return_value=host_items), \
         patch.object(merge_mod, "discover_docker_containers", return_value=[]):
        merged, conflicts = merge_mod.merge_discovered_apps(store, public_host="portly.example.com")

    assert len(conflicts) == 0
    nas = next(a for a in merged if a["id"] == "custom:nas")
    caddy = next(a for a in merged if a["id"] == "host:caddy:8080/tcp")
    assert nas["open_url"] == "http://192.168.1.50:8080"
    assert nas["host"] == "192.168.1.50"
    assert nas["local_only"] is False
    assert nas["status"] != "conflict"
    assert nas.get("pid") is None
    assert caddy["status"] == "up"


def test_remote_custom_app_proxy_config_tls_and_favicon_use_remote_host(tmp_path, monkeypatch):
    test_store = Store(str(tmp_path / "remote_api.db"))
    test_store.upsert_custom_app("nas", "NAS UI", "192.168.1.50", 8080)

    orig_store = app_module.store
    orig_cached = list(app_module._cached_apps)
    app_module.store = test_store
    # Simulate cached app where bind might still be 0.0.0.0 as well as store fallback
    app_module._cached_apps = [{
        "id": "custom:nas",
        "source": "custom",
        "name": "NAS UI",
        "host": "192.168.1.50",
        "bind": "0.0.0.0",
        "port": 8080,
        "proto": "tcp",
    }]

    tls_calls = []
    favicon_urls = []

    def fake_tls(host, port, timeout=2.0):
        tls_calls.append((host, port))
        return {"is_tls": False, "error": "mocked", "days_remaining": None, "valid_from": None, "valid_until": None, "issuer": None, "subject": None, "san": [], "self_signed": False, "expired": False}

    def fake_fetch_favicon_from_url(url, timeout=1.5, max_bytes=524288):
        favicon_urls.append(url)
        return None

    monkeypatch.setattr(app_module.tls_inspector, "inspect_tls_certificate", fake_tls)
    monkeypatch.setattr(favicon_module, "fetch_favicon_from_url", fake_fetch_favicon_from_url)

    try:
        client = TestClient(app_module.app)

        proxy_res = client.get("/api/apps/custom:nas/proxy-config?domain=nas.home.arpa")
        assert proxy_res.status_code == 200
        proxy_data = proxy_res.json()
        assert proxy_data["upstream_host"] == "192.168.1.50"
        assert "192.168.1.50:8080" in proxy_data["configs"]["caddy"]

        tls_res = client.get("/api/apps/custom:nas/tls")
        assert tls_res.status_code == 200
        assert tls_calls == [("192.168.1.50", 8080)]

        # Also verify store fallback when _cached_apps does not contain the custom app yet
        app_module._cached_apps = []
        proxy_fb = client.get("/api/apps/custom:nas/proxy-config?domain=nas.home.arpa")
        assert proxy_fb.status_code == 200
        assert proxy_fb.json()["upstream_host"] == "192.168.1.50"

        tls_fb = client.get("/api/apps/custom:nas/tls")
        assert tls_fb.status_code == 200
        assert tls_calls == [("192.168.1.50", 8080), ("192.168.1.50", 8080)]

        # Direct favicon fetch_or_generate_app_icon even with bind="0.0.0.0"
        favicon_module.fetch_or_generate_app_icon(
            {"id": "custom:nas", "name": "NAS UI", "host": "192.168.1.50", "bind": "0.0.0.0", "port": 8080},
            str(tmp_path / "icons"),
        )
        assert favicon_urls == ["http://192.168.1.50:8080/favicon.ico"]
    finally:
        app_module.store = orig_store
        app_module._cached_apps = orig_cached


def test_upsert_custom_app_preserves_masked_env_secrets(tmp_path):
    s = Store(str(tmp_path / "t.db"))
    s.upsert_custom_app(
        "svc",
        "Svc",
        "localhost",
        9000,
        env={"API_KEY": "super-secret-value", "PUBLIC": "1", "OLD": "gone"},
        custom_headers={"Authorization": "Bearer secret-tok"},
    )
    s.upsert_custom_app(
        "svc",
        "Svc Renamed",
        "localhost",
        9000,
        env={"API_KEY": "********", "PUBLIC": "2"},
        custom_headers={"Authorization": "********"},
    )
    saved = s.get_custom_app("svc")
    assert saved is not None
    assert saved["name"] == "Svc Renamed"
    assert saved["env"] == {"API_KEY": "super-secret-value", "PUBLIC": "2"}
    assert saved["custom_headers"] == {"Authorization": "Bearer secret-tok"}


def test_post_custom_apps_preserves_masked_env_and_remote_host(tmp_path, monkeypatch):
    test_store = Store(str(tmp_path / "api_secret.db"))
    orig_store = app_module.store
    orig_cached = list(app_module._cached_apps)
    app_module.store = test_store
    monkeypatch.setattr(merge_mod, "discover_host_ports", lambda: [])
    monkeypatch.setattr(merge_mod, "discover_docker_containers", lambda: [])

    try:
        client = TestClient(app_module.app)
        create_res = client.post("/api/custom-apps", json={
            "id": "svc",
            "name": "Remote Service",
            "host": "192.168.1.50",
            "port": 9000,
            "env": {"API_KEY": "super-secret-value", "PUBLIC": "1"},
        })
        assert create_res.status_code == 200
        assert create_res.json()["env"]["API_KEY"] == "********"

        update_res = client.post("/api/custom-apps", json={
            "id": "custom:svc",
            "name": "Remote Service Updated",
            "host": "192.168.1.50",
            "port": 9000,
            "env": {"API_KEY": "********", "PUBLIC": "2"},
        })
        assert update_res.status_code == 200
        assert update_res.json()["id"] == "svc"
        assert update_res.json()["env"]["API_KEY"] == "********"

        saved = test_store.get_custom_app("svc")
        assert saved is not None
        assert saved["host"] == "192.168.1.50"
        assert saved["env"] == {"API_KEY": "super-secret-value", "PUBLIC": "2"}
    finally:
        app_module.store = orig_store
        app_module._cached_apps = orig_cached
