from fastapi.testclient import TestClient
from portly.backend.app import app


def test_app_deep_link_serves_index():
    with TestClient(app) as client:
        res = client.get("/app/docker%3Aabc")
        assert res.status_code == 200
        assert "<!doctype html>" in res.text.lower() or "<div id=\"root\"" in res.text.lower()
