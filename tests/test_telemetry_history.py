"""Tests for SQLite long-term telemetry history and retention."""

import time
from fastapi.testclient import TestClient

from portly.backend import auth
from portly.backend.app import app, store


def test_telemetry_history_store_and_endpoint():
    now = time.time()
    store.record_telemetry_sample(
        {
            "ts": now - 7200,
            "cpu_pct": 12.5,
            "mem_pct": 45.0,
            "disk_pct": 60.0,
            "net_down_bps": 100.0,
            "net_up_bps": 50.0,
            "containers_running": 2,
            "listening_count": 5,
        },
        retention_days=30,
    )
    store.record_telemetry_sample(
        {
            "ts": now - 60,
            "cpu_pct": 25.0,
            "mem_pct": 50.0,
            "disk_pct": 60.0,
            "net_down_bps": 200.0,
            "net_up_bps": 75.0,
            "containers_running": 3,
            "listening_count": 6,
        },
        retention_days=30,
    )

    # Retention prunes samples older than retention_days
    store.record_telemetry_sample(
        {
            "ts": now - (40 * 86400),
            "cpu_pct": 99.0,
            "mem_pct": 99.0,
            "disk_pct": 99.0,
            "net_down_bps": 0.0,
            "net_up_bps": 0.0,
        },
        retention_days=30,
    )
    rows = store.get_telemetry_history(hours=24)
    assert len(rows) >= 2
    assert all(r["cpu_pct"] != 99.0 for r in rows)

    # Endpoint requires auth and returns samples + retention_days
    uid = "u_hist_test"
    username = "hist_admin"
    existing = store.get_user(username)
    if existing:
        store.delete_user(existing["id"])
    store.create_user(uid, username, auth.hash_password("StrongPassword123!"), role="admin")
    client = TestClient(app, headers={"Origin": "http://testserver"})
    try:
        assert client.post("/api/auth/login", json={"username": username, "password": "StrongPassword123!"}).status_code == 200
        res = client.get("/api/stats/history?hours=24")
        assert res.status_code == 200
        data = res.json()
        assert data["hours"] == 24
        assert data["retention_days"] == 30
        assert len(data["samples"]) >= 2
    finally:
        store.delete_user(uid)
