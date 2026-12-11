"""Tests for PATCH /api/apps/{id} custom name and icon URL scheme validation (Task 6.2)."""

from fastapi.testclient import TestClient
from portly.backend import auth
from portly.backend.app import app

client = TestClient(app)


def _admin_headers():
    tok = auth.create_session("u_ico_adm", "adm_ico", role="admin")
    return {"Authorization": f"Bearer {tok}"}


def test_icon_url_scheme_validated():
    headers = _admin_headers()

    for bad in ("javascript:alert(1)", "data:text/html,<svg>", "ftp://host/x.png"):
        res = client.patch("/api/apps/custom:demo", json={"icon": bad}, headers=headers)
        assert res.status_code == 400, f"Expected 400 for {bad!r}, got {res.status_code}"

    for good in ("https://example.com/icon.png", "http://localhost:8080/logo.svg", "/icons/app.png", ""):
        res = client.patch("/api/apps/custom:demo", json={"icon": good, "name": "Demo App"}, headers=headers)
        assert res.status_code == 200, f"Expected 200 for {good!r}, got {res.status_code}"
        assert res.json()["app"]["name"] == "Demo App"
