"""Tests for Task 4: health history fidelity, container exec timeout, workdir log paths, and process reaping."""

import asyncio
import sqlite3
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
from unittest.mock import MagicMock

from fastapi.testclient import TestClient

from portly.backend import app as app_module
from portly.backend import auth
from portly.backend.actions import docker_actions, process_actions
from portly.backend.store import Store


def _admin_headers():
    token = auth.create_session("u_task4_admin", "task4_admin", role="admin")
    return {"Authorization": f"Bearer {token}", "X-Portly-Client": "1"}


# ---------------------------------------------------------------------------
# 1. Health history schema migration, batch recording, and get_app_detail
# ---------------------------------------------------------------------------

def test_health_history_migrates_legacy_db_and_records_degraded_batch(tmp_path):
    db_path = str(tmp_path / "legacy.db")
    conn = sqlite3.connect(db_path)
    conn.executescript(
        """
        CREATE TABLE apps (id TEXT PRIMARY KEY, source TEXT NOT NULL, name TEXT, icon TEXT, category_id TEXT, tags TEXT DEFAULT '[]', notes TEXT DEFAULT '', pinned INTEGER DEFAULT NULL, hidden INTEGER DEFAULT NULL, sort_order INTEGER DEFAULT 0, url_override TEXT, created_at REAL NOT NULL);
        CREATE TABLE categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'auto', sort_order INTEGER DEFAULT 0);
        CREATE TABLE rules (id TEXT PRIMARY KEY, category_id TEXT NOT NULL, field TEXT NOT NULL, operator TEXT NOT NULL, value TEXT NOT NULL, priority INTEGER DEFAULT 10);
        CREATE TABLE custom_apps (id TEXT PRIMARY KEY, name TEXT NOT NULL, host TEXT NOT NULL DEFAULT 'localhost', port INTEGER NOT NULL, health_path TEXT DEFAULT '/health', health_interval INTEGER DEFAULT 30, start_cmd TEXT, stop_cmd TEXT, workdir TEXT, log_file TEXT, start_on_boot INTEGER DEFAULT 0, env_json TEXT DEFAULT '{}', update_cmd TEXT, expected_status TEXT DEFAULT '200,204,301,302', custom_headers TEXT DEFAULT '{}', managed_pid INTEGER, managed_pid_started REAL, created_at REAL NOT NULL);
        CREATE TABLE views (id TEXT PRIMARY KEY, name TEXT NOT NULL, filters_json TEXT DEFAULT '{}', sort_json TEXT DEFAULT '{}', group_by TEXT DEFAULT 'none', view_type TEXT DEFAULT 'table', columns_json TEXT DEFAULT '[]');
        CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, type TEXT NOT NULL, app_id TEXT, message TEXT NOT NULL, actor TEXT DEFAULT 'system');
        CREATE TABLE health_history (id INTEGER PRIMARY KEY AUTOINCREMENT, app_id TEXT NOT NULL, ts REAL NOT NULL, ok INTEGER NOT NULL, latency_ms REAL NOT NULL);
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'admin', created_at REAL NOT NULL);
        CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, username TEXT NOT NULL, role TEXT NOT NULL, created_at REAL NOT NULL, expires_at REAL NOT NULL);
        CREATE TABLE port_snapshots (app_id TEXT PRIMARY KEY, original_port INTEGER NOT NULL, new_port INTEGER NOT NULL, config_json TEXT NOT NULL, created_at REAL NOT NULL);
        CREATE TABLE port_reservations (id TEXT PRIMARY KEY, port INTEGER NOT NULL, proto TEXT NOT NULL DEFAULT 'tcp', name TEXT NOT NULL, service TEXT DEFAULT '', description TEXT DEFAULT '', created_by TEXT DEFAULT 'admin', created_at REAL NOT NULL);
        CREATE TABLE compose_stacks (name TEXT PRIMARY KEY, compose_yaml TEXT NOT NULL, status TEXT DEFAULT 'stopped', created_at REAL NOT NULL, updated_at REAL NOT NULL);
        CREATE TABLE login_attempts (key TEXT NOT NULL, ts REAL NOT NULL);
        CREATE TABLE setup_token (id INTEGER PRIMARY KEY CHECK (id = 1), token_hash TEXT NOT NULL);
        INSERT INTO health_history (app_id, ts, ok, latency_ms) VALUES ('custom:old_ok', 1000.0, 1, 5.0);
        INSERT INTO health_history (app_id, ts, ok, latency_ms) VALUES ('custom:old_down', 1001.0, 0, 0.0);
        PRAGMA user_version = 5;
        """
    )
    conn.commit()
    conn.close()

    migrated_store = Store(db_path)
    with migrated_store._get_connection() as c:
        cols = [r["name"] for r in c.execute("PRAGMA table_info(health_history);").fetchall()]
        assert {"status", "http_code", "error"}.issubset(set(cols))

    old_ok = migrated_store.get_latest_health("custom:old_ok")
    old_down = migrated_store.get_latest_health("custom:old_down")
    assert old_ok["status"] == "up"
    assert old_down["status"] == "down"

    migrated_store.record_health_batch([
        {
            "app_id": "custom:deg1",
            "ok": False,
            "latency_ms": 23.4,
            "status": "degraded",
            "http_code": 503,
            "error": "Service Unavailable",
        },
        {
            "app_id": "custom:up1",
            "ok": True,
            "latency_ms": 4.2,
            "status": "up",
            "http_code": 200,
            "error": "",
        },
    ])

    deg_latest = migrated_store.get_latest_health("custom:deg1")
    assert deg_latest["status"] == "degraded"
    assert deg_latest["ok"] is False
    assert deg_latest["http_code"] == 503
    assert deg_latest["error"] == "Service Unavailable"

    all_latest = migrated_store.get_all_latest_health()
    assert all_latest["custom:deg1"]["status"] == "degraded"
    assert all_latest["custom:deg1"]["http_code"] == 503
    assert all_latest["custom:up1"]["status"] == "up"
    assert all_latest["custom:up1"]["http_code"] == 200

    # Single record_health also preserves status, http_code, and error
    migrated_store.record_health(
        "custom:deg_single",
        ok=False,
        latency_ms=9.5,
        status="degraded",
        http_code=503,
        error="Degraded single",
    )
    single_latest = migrated_store.get_latest_health("custom:deg_single")
    assert single_latest["status"] == "degraded"
    assert single_latest["http_code"] == 503
    assert single_latest["error"] == "Degraded single"


def test_poll_and_get_app_detail_preserve_degraded_503_and_docker_healthy(monkeypatch, tmp_path):
    test_store = Store(str(tmp_path / "detail_health.db"))
    test_store.upsert_custom_app("api_svc", "API Service", "localhost", 8081, health_path="/health", health_interval=10)

    monkeypatch.setattr(app_module, "store", test_store)
    monkeypatch.setattr(
        app_module,
        "check_app_health",
        lambda ca: {
            "status": "degraded",
            "ok": False,
            "latency_ms": 18.7,
            "code": 503,
            "message": "TCP port is listening, but HTTP health check returned status 503",
        },
    )

    batch_calls = []
    orig_batch = test_store.record_health_batch

    def spy_batch(entries, max_history=200):
        batch_calls.append(entries)
        return orig_batch(entries, max_history=max_history)

    monkeypatch.setattr(test_store, "record_health_batch", spy_batch)
    asyncio.run(app_module.poll_health_and_tls_once({}, {}))
    assert len(batch_calls) == 1
    assert batch_calls[0][0]["status"] == "degraded"
    assert batch_calls[0][0]["http_code"] == 503

    monkeypatch.setattr(
        app_module,
        "_cached_apps",
        [
            {
                "id": "custom:api_svc",
                "source": "custom",
                "name": "API Service",
                "port": 8081,
                "status": "down",
            },
            {
                "id": "docker:pg:5432/tcp",
                "source": "docker",
                "name": "pg",
                "container_name": "pg",
                "port": 5432,
                "status": "up",
                "health": "healthy",
            },
        ],
    )
    monkeypatch.setattr(docker_actions, "inspect_container", lambda name, *a, **k: {"status": "running"})

    client = TestClient(app_module.app)

    # (a) Degraded health + HTTP 503 persists and returns in get_app_detail
    res_custom = client.get("/api/apps/custom:api_svc")
    assert res_custom.status_code == 200
    body_custom = res_custom.json()
    assert body_custom["health"]["status"] == "degraded"
    assert body_custom["health"]["ok"] is False
    assert body_custom["health"]["code"] == 503
    assert "503" in body_custom["health"]["error"]
    assert body_custom["health_history"][-1]["status"] == "degraded"
    assert body_custom["health_history"][-1]["http_code"] == 503

    # (b) Docker app with health="healthy" and no health_history returns health.ok is True
    res_docker = client.get("/api/apps/docker:pg:5432/tcp")
    assert res_docker.status_code == 200
    body_docker = res_docker.json()
    assert body_docker["health"]["status"] == "healthy"
    assert body_docker["health"]["ok"] is True


# ---------------------------------------------------------------------------
# 2. Container exec timeout uses dedicated client without /exec/{id}/kill
# ---------------------------------------------------------------------------

def test_exec_in_container_uses_dedicated_timeout_client_without_exec_kill(monkeypatch, tmp_path):
    test_store = Store(str(tmp_path / "exec_dedicated.db"))
    test_store.set_setting("safe_mode", "false")

    class FakeContainer:
        name = "web"
        id = "cid-web"

    class FakeAPI:
        def __init__(self):
            self.post_calls = []

        def exec_create(self, cid, cmd, **kwargs):
            return {"Id": "exec-timeout-1"}

        def exec_start(self, eid, stream=True, demux=False):
            def _gen():
                yield b"line1\n"
                raise OSError("Read timed out")
            return _gen()

        def exec_inspect(self, eid):
            return {"ExitCode": None}

        def _url(self, fmt, *args):
            return fmt.format(*args)

        def _post(self, *args, **kwargs):
            self.post_calls.append((args, kwargs))
            raise AssertionError("Must not POST to non-existent /exec/{id}/kill")

    fake_api = FakeAPI()
    closed = []
    fake_client = SimpleNamespace(
        api=fake_api,
        containers=SimpleNamespace(get=lambda name: FakeContainer()),
        close=lambda: closed.append(True),
    )

    from_env_timeouts = []

    def fake_from_env(**kwargs):
        from_env_timeouts.append(kwargs.get("timeout"))
        return fake_client

    import docker
    monkeypatch.setattr(docker, "from_env", fake_from_env)

    # Should fail before implementation if get_docker_client(timeout=3) was used or /exec/{id}/kill called
    res = docker_actions.exec_in_container("web", "ps aux", store=test_store, timeout=15)
    assert from_env_timeouts == [20]
    assert fake_api.post_calls == []
    assert closed == [True]
    assert "line1" in res["output"]
    assert "timed out after 15s" in res["output"]


# ---------------------------------------------------------------------------
# 3. Custom app log_file validation with workdir & traversal safety
# ---------------------------------------------------------------------------

def test_custom_app_workdir_log_file_allowed_on_save_import_and_stream(monkeypatch, tmp_path):
    test_store = Store(str(tmp_path / "workdir_log.db"))
    test_store.set_setting("safe_mode", "false")
    monkeypatch.setattr(app_module, "store", test_store)

    app_workdir = tmp_path / "my_service"
    app_workdir.mkdir()
    outside_dir = tmp_path / "outside"
    outside_dir.mkdir()
    isolated_tmp = tmp_path / "isolated_tmp"
    isolated_tmp.mkdir()
    data_dir = tmp_path / "portly_data"
    data_dir.mkdir()

    # Ensure tmp_path itself is NOT implicitly whitelisted by tempfile.gettempdir() or PORTLY_DATA_DIR
    monkeypatch.setattr(tempfile, "gettempdir", lambda: str(isolated_tmp))
    monkeypatch.setenv("PORTLY_DATA_DIR", str(data_dir))
    monkeypatch.delenv("PORTLY_LOG_DIRS", raising=False)

    inside_log = str(app_workdir / "service.log")
    outside_log = str(outside_dir / "escape.log")
    traversal_log = str(app_workdir / ".." / "outside" / "escape.log")

    # (c) Saving a custom app with log_file inside its workdir succeeds
    client = TestClient(app_module.app)
    res_ok = client.post(
        "/api/custom-apps",
        json={
            "id": "svc_wd",
            "name": "Service WD",
            "host": "localhost",
            "port": 9410,
            "workdir": str(app_workdir),
            "log_file": inside_log,
        },
        headers=_admin_headers(),
    )
    assert res_ok.status_code == 200
    assert res_ok.json()["log_file"] == inside_log

    # Relative log_file inside workdir also succeeds, while relative traversal is blocked
    res_rel_ok = client.post(
        "/api/custom-apps",
        json={
            "id": "svc_wd_rel",
            "name": "Service WD Rel",
            "host": "localhost",
            "port": 9415,
            "workdir": str(app_workdir),
            "log_file": "logs/rel.log",
        },
        headers=_admin_headers(),
    )
    assert res_rel_ok.status_code == 200

    res_rel_trav = client.post(
        "/api/custom-apps",
        json={
            "id": "svc_wd_rel_bad",
            "name": "Service WD Rel Bad",
            "host": "localhost",
            "port": 9416,
            "workdir": str(app_workdir),
            "log_file": "../outside/escape.log",
        },
        headers=_admin_headers(),
    )
    assert res_rel_trav.status_code == 400
    assert res_rel_trav.json()["detail"]["code"] == "INVALID_LOG_PATH"

    # Outside workdir and traversal outside workdir must still be rejected
    res_out = client.post(
        "/api/custom-apps",
        json={
            "id": "svc_bad",
            "name": "Service Bad",
            "host": "localhost",
            "port": 9411,
            "workdir": str(app_workdir),
            "log_file": outside_log,
        },
        headers=_admin_headers(),
    )
    assert res_out.status_code == 400
    assert res_out.json()["detail"]["code"] == "INVALID_LOG_PATH"

    res_trav = client.post(
        "/api/custom-apps",
        json={
            "id": "svc_trav",
            "name": "Service Trav",
            "host": "localhost",
            "port": 9412,
            "workdir": str(app_workdir),
            "log_file": traversal_log,
        },
        headers=_admin_headers(),
    )
    assert res_trav.status_code == 400
    assert res_trav.json()["detail"]["code"] == "INVALID_LOG_PATH"

    # Import preserves workdir log_file and sanitizes outside log_file
    test_store.apply_import({
        "custom_apps": [
            {
                "id": "imp_ok",
                "name": "Import OK",
                "port": 9413,
                "workdir": str(app_workdir),
                "log_file": inside_log,
            },
            {
                "id": "imp_bad",
                "name": "Import Bad",
                "port": 9414,
                "workdir": str(app_workdir),
                "log_file": traversal_log,
            },
        ]
    })
    assert test_store.get_custom_app("imp_ok")["log_file"] == inside_log
    assert test_store.get_custom_app("imp_bad")["log_file"] is None

    # Streaming writes to log_file inside workdir
    fake_proc = MagicMock()
    fake_proc.poll.return_value = None
    fake_proc.stdout.readline.side_effect = ["booted ok\n", ""]
    process_actions._log_buffers.pop("custom:svc_wd", None)
    process_actions._read_output_stream("custom:svc_wd", fake_proc, inside_log, workdir=str(app_workdir))
    assert (app_workdir / "service.log").exists()
    assert "booted ok" in (app_workdir / "service.log").read_text(encoding="utf-8")

    # Streaming refuses log_file outside workdir
    fake_proc2 = MagicMock()
    fake_proc2.poll.return_value = None
    fake_proc2.stdout.readline.side_effect = ["should not write\n", ""]
    process_actions._read_output_stream("custom:svc_bad", fake_proc2, outside_log, workdir=str(app_workdir))
    assert not (outside_dir / "escape.log").exists()


# ---------------------------------------------------------------------------
# 4. Exited custom Popen handles are reaped from _running_processes
# ---------------------------------------------------------------------------

def test_exited_custom_popen_processes_are_reaped(monkeypatch, tmp_path):
    store = Store(str(tmp_path / "reap.db"))
    store.set_setting("safe_mode", "false")
    process_actions._running_processes.clear()

    store.upsert_custom_app(
        app_id="short_lived",
        name="Short Lived",
        host="localhost",
        port=9450,
        start_cmd=f"{sys.executable} -c \"print('bye')\"",
        workdir=str(tmp_path),
    )

    try:
        res = process_actions.start_custom_app("custom:short_lived", store)
        assert res["status"] == "started"

        # Wait for the short-lived child + reader thread to finish and reap
        deadline = time.time() + 5.0
        while "custom:short_lived" in process_actions._running_processes and time.time() < deadline:
            time.sleep(0.05)

        assert "custom:short_lived" not in process_actions._running_processes

        # Also verify explicit reap_exited_processes removes exited handles while keeping live ones
        exited_proc = MagicMock()
        exited_proc.poll.return_value = 0
        live_proc = MagicMock()
        live_proc.poll.return_value = None
        process_actions._running_processes["custom:dead_one"] = exited_proc
        process_actions._running_processes["custom:live_one"] = live_proc

        reaped = process_actions.reap_exited_processes()
        assert "custom:dead_one" in reaped
        assert "custom:dead_one" not in process_actions._running_processes
        assert "custom:live_one" in process_actions._running_processes

        # poll_health_and_tls_once triggers background reaping as well
        monkeypatch.setattr(app_module, "store", store)
        dead_again = MagicMock()
        dead_again.poll.return_value = 1
        process_actions._running_processes["custom:dead_poll"] = dead_again
        asyncio.run(app_module.poll_health_and_tls_once({"custom:short_lived": time.time()}, {}))
        assert "custom:dead_poll" not in process_actions._running_processes
        assert "custom:live_one" in process_actions._running_processes
    finally:
        process_actions._running_processes.clear()
