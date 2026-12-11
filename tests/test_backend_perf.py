"""Performance and correctness tests for Task 7 backend optimizations."""

import asyncio
import base64
import concurrent.futures
import subprocess
import sys
import threading
import time
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from portly.backend import app as app_module
from portly.backend import auth
from portly.backend import favicon as favicon_module
from portly.backend.discovery import docker_src
from portly.backend.store import Store

PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


# ---------------------------------------------------------------------------
# 1. Auth session 30s TTL cache & lazy DUMMY_BCRYPT_HASH
# ---------------------------------------------------------------------------


def test_validate_session_ttl_cache_hits_store_once_and_expires(tmp_path, monkeypatch):
    test_store = Store(str(tmp_path / "auth_cache.db"))
    test_store.create_user("u_perf", "perf_user", auth.hash_password("ValidPassword123!"), role="admin")
    monkeypatch.setattr(auth, "_store", test_store)
    auth._sessions.clear()
    if hasattr(auth, "_session_cache_ts"):
        auth._session_cache_ts.clear()

    fake_mono = [1000.0]
    monkeypatch.setattr(auth.time, "monotonic", lambda: fake_mono[0])

    get_session_calls = 0
    get_user_calls = 0
    orig_get_session = test_store.get_session
    orig_get_user = test_store.get_user_by_id

    def spy_get_session(tok):
        nonlocal get_session_calls
        get_session_calls += 1
        return orig_get_session(tok)

    def spy_get_user(uid):
        nonlocal get_user_calls
        get_user_calls += 1
        return orig_get_user(uid)

    monkeypatch.setattr(test_store, "get_session", spy_get_session)
    monkeypatch.setattr(test_store, "get_user_by_id", spy_get_user)

    token = auth.create_session("u_perf", "perf_user", role="admin")
    try:
        # First validate populates cache -> 1 SQLite read
        s1 = auth.validate_session(token)
        assert s1 is not None
        assert s1["role"] == "admin"
        assert get_session_calls == 1
        assert get_user_calls == 1

        # Second validate within 30s TTL -> 0 SQLite reads
        fake_mono[0] = 1015.0
        s2 = auth.validate_session(token)
        assert s2 is not None
        assert s2["username"] == "perf_user"
        assert get_session_calls == 1
        assert get_user_calls == 1

        # Past 30s TTL -> revalidates against store
        fake_mono[0] = 1031.0
        s3 = auth.validate_session(token)
        assert s3 is not None
        assert get_session_calls == 2
        assert get_user_calls == 2
    finally:
        auth.revoke_session(token)


def test_validate_session_cache_respects_session_expiration(tmp_path, monkeypatch):
    test_store = Store(str(tmp_path / "auth_exp.db"))
    monkeypatch.setattr(auth, "_store", test_store)
    auth._sessions.clear()

    now_wall = [2000.0]
    now_mono = [100.0]
    monkeypatch.setattr(auth.time, "time", lambda: now_wall[0])
    monkeypatch.setattr(auth.time, "monotonic", lambda: now_mono[0])

    token = auth.create_session("u_exp", "exp_user", role="viewer")
    try:
        assert auth.validate_session(token) is not None
        # Still inside 30s monotonic TTL, but wall clock passed 7-day expires_at
        now_mono[0] = 105.0
        now_wall[0] = 2000.0 + (86400 * 7) + 5.0
        assert auth.validate_session(token) is None
    finally:
        auth.revoke_session(token)


def test_logout_and_user_mutations_invalidate_session_cache(tmp_path, monkeypatch):
    test_store = Store(str(tmp_path / "auth_inv.db"))
    monkeypatch.setattr(auth, "_store", test_store)
    monkeypatch.setattr(app_module, "store", test_store)
    auth._sessions.clear()
    auth._session_cache_ts.clear()

    pw_hash = auth.hash_password("ValidPassword123!")
    test_store.create_user("u_adm", "adm_user", pw_hash, role="admin")
    test_store.create_user("u_bob", "bob_user", pw_hash, role="admin")

    get_session_calls = 0
    orig_get_session = test_store.get_session

    def spy_get_session(tok):
        nonlocal get_session_calls
        get_session_calls += 1
        return orig_get_session(tok)

    monkeypatch.setattr(test_store, "get_session", spy_get_session)

    # 1. Logout invalidates cache immediately
    tok_logout = auth.create_session("u_bob", "bob_user", role="admin")
    assert auth.validate_session(tok_logout) is not None
    assert auth.validate_session(tok_logout) is not None
    assert get_session_calls == 1

    bob_client = TestClient(app_module.app)
    bob_client.cookies.set("portly_session", tok_logout)
    res = bob_client.post("/api/auth/logout")
    assert res.status_code == 200
    assert auth.validate_session(tok_logout) is None

    # 2. Role change invalidates target user's cached session immediately
    adm_tok = auth.create_session("u_adm", "adm_user", role="admin")
    adm_client = TestClient(app_module.app)
    adm_client.cookies.set("portly_session", adm_tok)

    bob_tok = auth.create_session("u_bob", "bob_user", role="admin")
    assert auth.validate_session(bob_tok) is not None
    res_role = adm_client.patch(
        "/api/users/u_bob/role",
        json={"role": "viewer"},
    )
    assert res_role.status_code == 200
    assert auth.validate_session(bob_tok) is None

    # 3. Password change invalidates target user's cached session immediately
    bob_tok2 = auth.create_session("u_bob", "bob_user", role="viewer")
    assert auth.validate_session(bob_tok2) is not None
    res_pw = adm_client.post(
        "/api/users/u_bob/password",
        json={"new_password": "NewValidPassword456!"},
    )
    assert res_pw.status_code == 200
    assert auth.validate_session(bob_tok2) is None

    # 4. Delete user invalidates target user's cached session immediately
    bob_tok3 = auth.create_session("u_bob", "bob_user", role="viewer")
    assert auth.validate_session(bob_tok3) is not None
    res_del = adm_client.delete("/api/users/u_bob")
    assert res_del.status_code == 200
    assert auth.validate_session(bob_tok3) is None

    auth.revoke_session(adm_tok)


def test_validate_session_cache_thread_safety(tmp_path, monkeypatch):
    test_store = Store(str(tmp_path / "auth_threads.db"))
    monkeypatch.setattr(auth, "_store", test_store)
    auth._sessions.clear()
    auth._session_cache_ts.clear()

    tok = auth.create_session("u_thr", "thr_user", role="admin")
    # Warm cache once
    assert auth.validate_session(tok) is not None

    get_session_calls = 0
    orig_get_session = test_store.get_session

    def spy_get_session(t):
        nonlocal get_session_calls
        get_session_calls += 1
        return orig_get_session(t)

    monkeypatch.setattr(test_store, "get_session", spy_get_session)

    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            futs = [pool.submit(auth.validate_session, tok) for _ in range(32)]
            results = [f.result(timeout=2.0) for f in futs]
        assert all(r is not None and r["username"] == "thr_user" for r in results)
        assert get_session_calls == 0
    finally:
        auth.revoke_session(tok)


def test_dummy_bcrypt_hash_is_lazy_on_import():
    script = (
        "import bcrypt\n"
        "calls = []\n"
        "orig = bcrypt.hashpw\n"
        "def spy(*a, **kw):\n"
        "    calls.append(1)\n"
        "    return orig(*a, **kw)\n"
        "bcrypt.hashpw = spy\n"
        "from portly.backend import auth\n"
        "assert len(calls) == 0, f'bcrypt.hashpw called {len(calls)} times at import'\n"
        "auth.verify_dummy_password('wrong-password')\n"
        "assert len(calls) == 1\n"
        "auth.verify_dummy_password('wrong-password-2')\n"
        "assert len(calls) == 1\n"
    )
    proc = subprocess.run(
        [sys.executable, "-c", script],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr or proc.stdout


# ---------------------------------------------------------------------------
# 2. SQLite indexes, event pruning throttle, and bulk_update_overrides
# ---------------------------------------------------------------------------


def test_sessions_table_has_user_id_index(tmp_path):
    test_store = Store(str(tmp_path / "indexes.db"))
    with test_store._get_connection() as conn:
        indexes = [row["name"] for row in conn.execute("PRAGMA index_list('sessions')").fetchall()]
    assert "idx_sessions_user_id" in indexes


def test_log_event_throttles_pruning_and_prune_events(tmp_path):
    test_store = Store(str(tmp_path / "events_throttle.db"))
    for i in range(49):
        test_store.log_event("port_opened", f"msg {i}", max_events=10)

    with test_store._get_connection() as conn:
        cnt_49 = conn.execute("SELECT COUNT(*) FROM events").fetchone()[0]
    assert cnt_49 == 49

    # 50th insert triggers pruning
    test_store.log_event("port_opened", "msg 49", max_events=10)
    with test_store._get_connection() as conn:
        cnt_50 = conn.execute("SELECT COUNT(*) FROM events").fetchone()[0]
    assert cnt_50 == 10

    # Manual prune_events (also invoked by background_maintenance) prunes immediately
    for i in range(15):
        test_store.log_event("port_opened", f"extra {i}", max_events=10)
    with test_store._get_connection() as conn:
        cnt_before = conn.execute("SELECT COUNT(*) FROM events").fetchone()[0]
    assert cnt_before == 25

    test_store.prune_events(max_events=10)
    with test_store._get_connection() as conn:
        cnt_after = conn.execute("SELECT COUNT(*) FROM events").fetchone()[0]
    assert cnt_after == 10


def test_bulk_update_overrides_single_transaction_and_preserves_fields(tmp_path, monkeypatch):
    test_store = Store(str(tmp_path / "bulk_tx.db"))
    test_store.upsert_app_override("custom:a", name="Alpha", notes="keep-me", tags=["prod"])

    conn_entries = 0
    orig_get_conn = test_store._get_connection

    class _ConnCounter:
        def __init__(self, cm):
            self._cm = cm

        def __enter__(self):
            nonlocal conn_entries
            conn_entries += 1
            return self._cm.__enter__()

        def __exit__(self, *args):
            return self._cm.__exit__(*args)

    monkeypatch.setattr(test_store, "_get_connection", lambda: _ConnCounter(orig_get_conn()))

    ids = ["custom:a", "custom:b", "custom:c"]
    res_move = test_store.bulk_update_overrides(ids, "move", category_id="databases")
    assert res_move == ids
    assert conn_entries == 1

    res_tag = test_store.bulk_update_overrides(ids, "tag", tag="v2")
    assert res_tag == ids
    assert conn_entries == 2

    res_pin = test_store.bulk_update_overrides(ids, "pin")
    assert res_pin == ids
    assert conn_entries == 3

    res_unpin = test_store.bulk_update_overrides(["custom:b"], "unpin")
    assert res_unpin == ["custom:b"]
    res_hide = test_store.bulk_update_overrides(["custom:c"], "hide")
    assert res_hide == ["custom:c"]
    res_unhide = test_store.bulk_update_overrides(["custom:c"], "unhide")
    assert res_unhide == ["custom:c"]

    app_a = test_store.get_app("custom:a")
    assert app_a["name"] == "Alpha"
    assert app_a["notes"] == "keep-me"
    assert app_a["category_id"] == "databases"
    assert app_a["tags"] == ["prod", "v2"]
    assert app_a["pinned"] is True

    app_b = test_store.get_app("custom:b")
    assert app_b["category_id"] == "databases"
    assert app_b["tags"] == ["v2"]
    assert app_b["pinned"] is False

    app_c = test_store.get_app("custom:c")
    assert app_c["hidden"] is False


# ---------------------------------------------------------------------------
# 3. Adaptive Docker stats worker (pause at 0 clients, 6s poll when active)
# ---------------------------------------------------------------------------


def test_docker_stats_worker_pauses_at_zero_and_polls_6s_when_active(monkeypatch):
    docker_src.set_active_clients(0)
    assert docker_src.get_active_clients() == 0

    fake_container = SimpleNamespace(id="abc1234567890")
    list_calls = []
    wait_timeouts = []

    fake_client = SimpleNamespace(
        containers=SimpleNamespace(list=lambda filters=None: list_calls.append(filters) or [fake_container])
    )
    monkeypatch.setattr(docker_src, "_client", fake_client)
    monkeypatch.setattr(docker_src, "_docker_available", True)
    monkeypatch.setattr(docker_src, "_collect_running_container_stats", lambda containers: {"abc123456789"})
    monkeypatch.setattr(docker_src, "_background_workers_enabled", True)
    docker_src._stats_stop_event.clear()

    # Spy on condition waits: while 0 clients, once woken with active_clients=1 it polls,
    # waits 6.0s, then we stop the worker cleanly.
    orig_cond = docker_src._stats_cond

    class _SpyCond:
        def __enter__(self):
            return orig_cond.__enter__()

        def __exit__(self, *args):
            return orig_cond.__exit__(*args)

        def notify_all(self):
            return orig_cond.notify_all()

        def wait(self, timeout=None):
            wait_timeouts.append(timeout)
            if len(wait_timeouts) == 1 and docker_src._active_clients == 0:
                # Simulate SSE client connecting while worker is paused
                docker_src._active_clients = 1
                return True
            if timeout == 6.0:
                docker_src._stats_stop_event.set()
                return True
            return orig_cond.wait(timeout=0.01)

    monkeypatch.setattr(docker_src, "_stats_cond", _SpyCond())
    docker_src._stats_worker_loop()

    assert len(list_calls) == 1
    assert 6.0 in wait_timeouts
    docker_src.set_active_clients(0)


def test_sse_stream_updates_docker_active_clients(monkeypatch):
    docker_src.set_active_clients(0)
    monkeypatch.setattr(app_module, "_sse_subscribers", [])
    monkeypatch.setattr(app_module, "is_docker_available", lambda: (False, ""))
    monkeypatch.setattr(app_module, "get_current_stats", lambda **kw: {})

    req = MagicMock()

    async def _run():
        # First call returns False (yields initial snapshot), second returns True (disconnects)
        calls = iter([False, True])

        async def is_disc():
            return next(calls, True)

        req.is_disconnected = is_disc
        res = await app_module.sse_stream(req, user={"role": "admin"})
        gen = res.body_iterator
        await gen.__anext__()
        assert docker_src.get_active_clients() == 1
        with pytest.raises(StopAsyncIteration):
            await gen.__anext__()
        assert docker_src.get_active_clients() == 0

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# 4. Favicon singleflight & dedicated ThreadPoolExecutor(max_workers=4)
# ---------------------------------------------------------------------------


def test_concurrent_fetch_favicon_singleflight_probes_once(tmp_path, monkeypatch):
    icons_dir = str(tmp_path / "icons_sf")
    probe_started = threading.Event()
    release_probe = threading.Event()
    probe_calls = 0
    probe_lock = threading.Lock()

    def slow_fetch(url, **kwargs):
        nonlocal probe_calls
        with probe_lock:
            probe_calls += 1
        probe_started.set()
        release_probe.wait(timeout=2.0)
        return PNG_1X1, "image/png"

    monkeypatch.setattr(favicon_module, "fetch_favicon_from_url", slow_fetch)
    monkeypatch.setattr(favicon_module, "_probe_page_for_icon", lambda *a, **kw: None)

    app_obj = {"id": "custom:sf-app", "name": "Singleflight", "host": "127.0.0.1", "port": 18080}

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(favicon_module.fetch_or_generate_app_icon, app_obj, icons_dir) for _ in range(8)]
        assert probe_started.wait(timeout=2.0)
        time.sleep(0.05)
        release_probe.set()
        results = [f.result(timeout=3.0) for f in futures]

    assert probe_calls == 1
    assert all(data == PNG_1X1 and mime == "image/png" for data, mime in results)


def test_favicon_executor_is_bounded_and_does_not_block_default_loop(tmp_path, monkeypatch):
    icons_dir = str(tmp_path / "icons_pool")
    executor = favicon_module.get_favicon_executor()
    assert executor._max_workers == 4

    release = threading.Event()
    active = 0
    max_active = 0
    active_lock = threading.Lock()

    def slow_probe(url, **kwargs):
        nonlocal active, max_active
        with active_lock:
            active += 1
            max_active = max(max_active, active)
        release.wait(timeout=2.0)
        with active_lock:
            active -= 1
        return None

    monkeypatch.setattr(favicon_module, "fetch_favicon_from_url", slow_probe)
    monkeypatch.setattr(favicon_module, "_probe_page_for_icon", lambda *a, **kw: None)

    async def _run():
        tasks = [
            asyncio.create_task(
                favicon_module.fetch_or_generate_app_icon_async(
                    {"id": f"custom:slow-{i}", "name": f"Slow{i}", "host": "127.0.0.1", "port": 18100 + i},
                    icons_dir,
                )
            )
            for i in range(6)
        ]
        # Give favicon workers a moment to saturate max_workers=4
        await asyncio.sleep(0.05)
        # Default asyncio thread pool must remain completely responsive
        fast_val = await asyncio.wait_for(asyncio.to_thread(lambda: "ok"), timeout=0.5)
        assert fast_val == "ok"
        assert max_active <= 4
        release.set()
        await asyncio.gather(*tasks)

    asyncio.run(_run())


def test_favicon_async_client_disconnect_does_not_cancel_shared_probe(tmp_path, monkeypatch):
    icons_dir = str(tmp_path / "icons_shield")
    probe_calls = 0
    probe_lock = threading.Lock()
    pool_blocker = threading.Event()
    workers_busy = threading.Barrier(5, timeout=2.0)

    def slow_fetch(url, **kwargs):
        nonlocal probe_calls
        with probe_lock:
            probe_calls += 1
        return PNG_1X1, "image/png"

    monkeypatch.setattr(favicon_module, "fetch_favicon_from_url", slow_fetch)
    monkeypatch.setattr(favicon_module, "_probe_page_for_icon", lambda *a, **kw: None)

    executor = favicon_module.get_favicon_executor()

    def occupy_worker():
        workers_busy.wait()
        pool_blocker.wait(timeout=3.0)

    async def _run():
        occupiers = [executor.submit(occupy_worker) for _ in range(4)]
        try:
            # Ensure all 4 workers are occupied so the shared probe future is queued (cancellable)
            await asyncio.to_thread(workers_busy.wait)

            app_obj = {"id": "custom:shield-test", "name": "Shield", "host": "127.0.0.1", "port": 18200}
            task_a = asyncio.create_task(favicon_module.fetch_or_generate_app_icon_async(app_obj, icons_dir))
            task_b = asyncio.create_task(favicon_module.fetch_or_generate_app_icon_async(app_obj, icons_dir))
            await asyncio.sleep(0.05)

            # Simulate client A disconnecting while client B still waits on the shared probe
            task_a.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task_a

            pool_blocker.set()
            res_b = await asyncio.wait_for(task_b, timeout=3.0)
            assert res_b == (PNG_1X1, "image/png")
            assert probe_calls == 1
        finally:
            pool_blocker.set()
            for f in occupiers:
                f.result(timeout=3.0)

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# 5. Task 6 carry-over cleanups in app.py
# ---------------------------------------------------------------------------


def test_refresh_discovery_does_not_serialize_unused_snapshot_fingerprint(monkeypatch):
    q = asyncio.Queue(maxsize=8)
    monkeypatch.setattr(app_module, "_sse_subscribers", [q])
    monkeypatch.setattr(app_module, "_last_sse_structural_key", None)
    monkeypatch.setattr(app_module, "_refresh_seq", 0)
    monkeypatch.setattr(app_module, "_refresh_done_seq", 0)
    monkeypatch.setattr(app_module, "merge_discovered_apps", lambda store, public_host="": ([], []))
    monkeypatch.setattr(app_module, "detect_changes", lambda apps, conflicts, store: [])
    monkeypatch.setattr(app_module, "is_docker_available", lambda: (True, ""))
    monkeypatch.setattr(app_module, "collect_snapshot", lambda **kw: {})
    monkeypatch.setattr(app_module, "get_current_stats", lambda **kw: {})
    monkeypatch.setattr(
        app_module,
        "_sse_snapshot_fingerprint",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("_sse_snapshot_fingerprint should not run")),
    )

    asyncio.run(app_module._real_refresh_discovery())
    assert not q.empty()


def test_auto_relock_offloaded_via_to_thread_safe_sse(monkeypatch):
    store = app_module.store
    store.set_setting("safe_mode", "false")
    store.set_setting("auto_relock_seconds", "5")
    q = asyncio.Queue(maxsize=8)
    monkeypatch.setattr(app_module, "_sse_subscribers", [q])
    monkeypatch.setattr(app_module, "_safe_mode_unlocked_at", 1.0)

    async def _run():
        monkeypatch.setattr(app_module, "_main_event_loop", asyncio.get_running_loop())
        res = await asyncio.to_thread(app_module._auto_relock_safe_mode_if_expired)
        assert res is True
        await asyncio.sleep(0.01)
        assert not q.empty()

    try:
        asyncio.run(_run())
    finally:
        store.set_setting("safe_mode", "true")
        app_module._safe_mode_unlocked_at = None


def test_background_maintenance_step_offloads_relock_and_prunes_events(monkeypatch):
    gate = threading.Event()
    prune_calls = []

    def slow_relock():
        assert gate.wait(timeout=0.5), "background_maintenance blocked event loop on _auto_relock_safe_mode_if_expired"
        return False

    monkeypatch.setattr(app_module, "_auto_relock_safe_mode_if_expired", slow_relock)
    monkeypatch.setattr(app_module.store, "prune_events", lambda: prune_calls.append(1))
    monkeypatch.setattr(auth, "prune_expired_sessions", lambda: None)

    async def _run():
        async def release():
            await asyncio.sleep(0.02)
            gate.set()

        t = asyncio.create_task(release())
        await app_module._background_maintenance_step(60)
        await t

    asyncio.run(_run())
    assert prune_calls == [1]


def test_auth_manager_and_revoke_user_sessions(tmp_path, monkeypatch):
    test_store = Store(str(tmp_path / "auth_mgr.db"))
    monkeypatch.setattr(auth, "_store", test_store)
    auth._sessions.clear()
    if hasattr(auth, "_session_cache_ts"):
        auth._session_cache_ts.clear()

    tok = auth.create_session("u_mgr", "mgr", role="admin")
    try:
        assert auth.AuthManager.validate_session(tok) is not None
        auth.revoke_user_sessions("u_mgr")
        assert auth.AuthManager.validate_session(tok) is None
    finally:
        auth.revoke_session(tok)


def test_bulk_action_endpoint_wires_bulk_update_overrides(monkeypatch):
    calls = []

    def spy_bulk(app_ids, action, category_id=None, tag=None):
        calls.append((app_ids, action, category_id, tag))
        return list(app_ids)

    monkeypatch.setattr(app_module.store, "bulk_update_overrides", spy_bulk)
    monkeypatch.setattr(app_module.store, "get_user_count", lambda: 1)
    tok = auth.create_session("u_bulk_adm", "bulk_adm", role="admin")
    try:
        client = TestClient(app_module.app)
        client.cookies.set("portly_session", tok)
        res = client.post(
            "/api/apps/bulk",
            json={"ids": ["custom:1", "custom:2"], "action": "move", "category_id": "databases"},
        )
        assert res.status_code == 200
        assert res.json()["succeeded"] == ["custom:1", "custom:2"]
        assert calls == [(["custom:1", "custom:2"], "move", "databases", None)]
    finally:
        auth.revoke_session(tok)

