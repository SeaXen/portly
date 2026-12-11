"""Tests for settings export/import round-trip (Task 6.2)."""

from fastapi.testclient import TestClient
from portly.backend import auth
from portly.backend.app import app

client = TestClient(app)


def _admin_headers():
    tok = auth.create_session("u_exp_adm", "adm_exp", role="admin")
    return {"Authorization": f"Bearer {tok}"}


def test_settings_export_import_roundtrip():
    headers = _admin_headers()
    desired = {
        "layout": "b",
        "theme": "nord",
        "system_ports_extra": "2222,8888",
        "show_system_ports": "true",
    }
    res = client.patch("/api/settings", json=desired, headers=headers)
    assert res.status_code == 200

    exported = client.get("/api/export?format=json", headers=headers)
    assert exported.status_code == 200
    backup = exported.json()
    for k, v in desired.items():
        assert backup["settings"][k] == v

    # Mutate settings to something else first
    client.patch(
        "/api/settings",
        json={"layout": "d", "theme": "dark", "system_ports_extra": "", "show_system_ports": "false"},
        headers=headers,
    )

    imp = client.post("/api/import", json=backup, headers=headers)
    assert imp.status_code == 200

    after = client.get("/api/settings", headers=headers).json()
    for k, v in desired.items():
        assert after[k] == v

    # Restore clean defaults
    client.patch(
        "/api/settings",
        json={"layout": "d", "theme": "dark", "system_ports_extra": "", "show_system_ports": "false"},
        headers=headers,
    )
