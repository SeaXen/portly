"""Tests for layout, 10 themes, and system_ports settings (Task 2.5)."""

from fastapi.testclient import TestClient
from portly.backend import auth
from portly.backend.app import app, store

client = TestClient(app)


def _admin_headers():
    tok = auth.create_session("u_s25_adm", "adm25", role="admin")
    return {"Authorization": f"Bearer {tok}"}


def _viewer_headers():
    tok = auth.create_session("u_s25_view", "view25", role="viewer")
    return {"Authorization": f"Bearer {tok}"}


def test_settings_defaults_include_layout_and_system_ports():
    res = client.get("/api/settings", headers=_admin_headers())
    assert res.status_code == 200
    data = res.json()
    assert data["layout"] == "d"
    assert data["show_system_ports"] == "false"
    assert data["system_ports_extra"] == ""


def test_layout_validation():
    for lid in ("a", "b", "c", "d", "e", "f"):
        res = client.patch("/api/settings", json={"layout": lid}, headers=_admin_headers())
        assert res.status_code == 200
        assert res.json()["layout"] == lid
    assert client.patch("/api/settings", json={"layout": "z"}, headers=_admin_headers()).status_code == 400
    # Restore default
    client.patch("/api/settings", json={"layout": "d"}, headers=_admin_headers())


def test_theme_validation_all_10_plus_system():
    for tid in ("light", "dark", "oled", "midnight", "nord", "dracula", "solarized", "rose", "forest", "sunset", "system"):
        res = client.patch("/api/settings", json={"theme": tid}, headers=_admin_headers())
        assert res.status_code == 200
        assert res.json()["theme"] == tid
    assert client.patch("/api/settings", json={"theme": "neon"}, headers=_admin_headers()).status_code == 400
    client.patch("/api/settings", json={"theme": "dark"}, headers=_admin_headers())


def test_show_system_ports_and_extra_ports_validation():
    res = client.patch(
        "/api/settings",
        json={"show_system_ports": "on", "system_ports_extra": "8080, 9000"},
        headers=_admin_headers(),
    )
    assert res.status_code == 200
    assert res.json()["show_system_ports"] == "true"
    assert res.json()["system_ports_extra"] == "8080,9000"

    assert client.patch("/api/settings", json={"system_ports_extra": "abc"}, headers=_admin_headers()).status_code == 400
    assert client.patch("/api/settings", json={"system_ports_extra": "0,9000"}, headers=_admin_headers()).status_code == 400
    assert client.patch("/api/settings", json={"system_ports_extra": "70000"}, headers=_admin_headers()).status_code == 400
    client.patch("/api/settings", json={"show_system_ports": "false", "system_ports_extra": ""}, headers=_admin_headers())


def test_viewer_cannot_patch_layout_settings(monkeypatch):
    monkeypatch.setattr(store, "get_user_count", lambda: 1)
    res = client.patch("/api/settings", json={"layout": "a"}, headers=_viewer_headers())
    assert res.status_code == 403
