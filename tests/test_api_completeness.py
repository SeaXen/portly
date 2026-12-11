"""Tests for Task 5: API completeness, bulk unpin/reorder, rules, stacks, notifications, discovery IDs, CSRF/CORS, audit actor, and CLI host process handling."""

import asyncio
import json
import sys
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from portly import cli
from portly.backend import app as app_module
from portly.backend import auth, notifications
from portly.backend.actions import docker_actions, process_actions
from portly.backend.categories import categorize_app, match_rule
from portly.backend.discovery import docker_src, host as host_src
from portly.backend.discovery.merge import merge_discovered_apps
from portly.backend.ports import plan_port_change
from portly.backend.store import Store


client = TestClient(app_module.app)


@pytest.fixture
def admin_client(monkeypatch):
    monkeypatch.setattr(app_module.store, "get_user_count", lambda: 1)
    token = auth.create_session("u_t5_admin", "alice_t5", role="admin")
    c = TestClient(app_module.app)
    c.cookies.set("portly_session", token)
    try:
        yield c
    finally:
        auth.revoke_session(token)


# ---------------------------------------------------------------------------
# 1. Bulk unpin & validation (400)
# ---------------------------------------------------------------------------


def test_bulk_unpin_and_invalid_actions(admin_client, monkeypatch):
    store = app_module.store
    store.upsert_app_override("custom:t5_bulk", pinned=True)

    async def _noop_refresh():
        return None

    monkeypatch.setattr(app_module, "refresh_discovery", _noop_refresh)

    res_unpin = admin_client.post(
        "/api/apps/bulk",
        json={"ids": ["custom:t5_bulk"], "action": "unpin"},
    )
    assert res_unpin.status_code == 200
    assert res_unpin.json()["count"] == 1
    assert res_unpin.json()["succeeded"] == ["custom:t5_bulk"]
    assert store.get_app("custom:t5_bulk")["pinned"] is False

    # Invalid action -> 400
    res_bad = admin_client.post(
        "/api/apps/bulk",
        json={"ids": ["custom:t5_bulk"], "action": "unknown_action"},
    )
    assert res_bad.status_code == 400

    # Missing category_id on move -> 400
    res_move_missing = admin_client.post(
        "/api/apps/bulk",
        json={"ids": ["custom:t5_bulk"], "action": "move"},
    )
    assert res_move_missing.status_code == 400

    # Missing/blank tag on tag -> 400
    res_tag_missing = admin_client.post(
        "/api/apps/bulk",
        json={"ids": ["custom:t5_bulk"], "action": "tag", "tag": "   "},
    )
    assert res_tag_missing.status_code == 400


# ---------------------------------------------------------------------------
# 2. Reorder apps endpoint & persistence
# ---------------------------------------------------------------------------


def test_reorder_apps_persists_and_allows_safe_mode(monkeypatch):
    store = app_module.store
    monkeypatch.setattr(store, "get_user_count", lambda: 2)
    admin_token = auth.create_session("u_reord_a", "admin_reord", role="admin")
    viewer_token = auth.create_session("u_reord_v", "viewer_reord", role="viewer")

    store.upsert_custom_app("reord_one", "Reord One", "localhost", 19101)
    store.upsert_custom_app("reord_two", "Reord Two", "localhost", 19102)
    store.set_setting("safe_mode", "true")

    monkeypatch.setattr(
        app_module,
        "_cached_apps",
        [
            {"id": "custom:reord_one", "source": "custom", "name": "Reord One", "port": 19101, "sort_order": 0},
            {"id": "custom:reord_two", "source": "custom", "name": "Reord Two", "port": 19102, "sort_order": 0},
        ],
    )
    from portly.backend.discovery import merge as merge_mod
    monkeypatch.setattr(merge_mod, "discover_docker_containers", lambda: [])
    monkeypatch.setattr(merge_mod, "discover_host_ports", lambda: [])

    try:
        # Viewer blocked -> 403
        vc = TestClient(app_module.app)
        vc.cookies.set("portly_session", viewer_token)
        res_v = vc.post("/api/apps/reorder", json={"app_ids": ["custom:reord_two", "custom:reord_one"]})
        assert res_v.status_code == 403

        # Admin allowed even in Safe Mode -> 200
        ac = TestClient(app_module.app)
        ac.cookies.set("portly_session", admin_token)
        res = ac.post(
            "/api/apps/reorder",
            json={"app_ids": ["custom:reord_two", "custom:reord_one"]},
        )
        assert res.status_code == 200
        assert res.json()["status"] == "ok"
        assert res.json()["count"] == 2

        overrides = store.get_all_app_overrides()
        assert overrides["custom:reord_two"]["sort_order"] == 0
        assert overrides["custom:reord_one"]["sort_order"] == 1

        cached_by_id = {a["id"]: a for a in app_module._cached_apps}
        assert cached_by_id["custom:reord_two"]["sort_order"] == 0
        assert cached_by_id["custom:reord_one"]["sort_order"] == 1

        merged_apps, _ = merge_discovered_apps(store)
        merged_by_id = {a["id"]: a for a in merged_apps}
        assert merged_by_id["custom:reord_two"]["sort_order"] == 0
        assert merged_by_id["custom:reord_one"]["sort_order"] == 1
    finally:
        auth.revoke_session(admin_token)
        auth.revoke_session(viewer_token)
        store.delete_custom_app("reord_one")
        store.delete_custom_app("reord_two")


# ---------------------------------------------------------------------------
# 3. Stacks merge + 503/500 on stack action & update apply
# ---------------------------------------------------------------------------


def test_stacks_merges_portly_and_discovered(admin_client, monkeypatch):
    store = app_module.store
    store.save_compose_stack("managed-stack", "services:\n  web:\n    image: nginx\n")

    c_managed = MagicMock()
    c_managed.status = "running"
    c_managed.labels = {
        "com.docker.compose.project": "managed-stack",
        "com.docker.compose.project.working_dir": "/srv/managed",
    }
    c_managed.attrs = {
        "NetworkSettings": {"Ports": {"80/tcp": [{"HostIp": "0.0.0.0", "HostPort": "8080"}]}},
        "HostConfig": {},
    }

    c_discovered = MagicMock()
    c_discovered.status = "running"
    c_discovered.labels = {
        "com.docker.compose.project": "host-only-proj",
        "com.docker.compose.project.working_dir": "/opt/stacks/host-only",
        "com.docker.compose.project.config_files": "/opt/stacks/host-only/compose.yml",
    }
    c_discovered.attrs = {
        "NetworkSettings": {"Ports": {"5432/tcp": [{"HostIp": "127.0.0.1", "HostPort": "5432"}]}},
        "HostConfig": {},
    }

    mock_client = MagicMock()
    mock_client.containers.list.return_value = [c_managed, c_discovered]
    monkeypatch.setattr(app_module, "get_docker_client", lambda: mock_client)

    try:
        res = admin_client.get("/api/stacks")
        assert res.status_code == 200
        stacks = {s["name"]: s for s in res.json()["stacks"]}
        assert "managed-stack" in stacks
        assert stacks["managed-stack"]["compose_source"] == "portly"
        assert stacks["managed-stack"]["source"] == "portly"
        assert stacks["managed-stack"]["ports"] == [8080]

        assert "host-only-proj" in stacks
        disc = stacks["host-only-proj"]
        assert disc["compose_source"] == "discovered"
        assert disc["source"] == "discovered"
        assert disc["status"] == "running"
        assert disc["containers_running"] == 1
        assert disc["ports"] == [5432]
        assert disc["working_dir"] == "/opt/stacks/host-only"
        assert disc["config_file"] == "/opt/stacks/host-only/compose.yml"
    finally:
        store.delete_compose_stack("managed-stack")


def test_stacks_discovered_when_zero_saved_stacks(admin_client, monkeypatch):
    # Ensure when Portly has 0 saved stacks, discovered host compose projects still appear
    monkeypatch.setattr(app_module.store, "get_compose_stacks", lambda: [])
    c_disc = MagicMock()
    c_disc.status = "exited"
    c_disc.labels = {"com.docker.compose.project": "only-discovered"}
    c_disc.attrs = {
        "NetworkSettings": {"Ports": {}},
        "HostConfig": {"PortBindings": {"3000/tcp": [{"HostIp": "0.0.0.0", "HostPort": "3000"}]}},
    }
    mock_client = MagicMock()
    mock_client.containers.list.return_value = [c_disc]
    monkeypatch.setattr(app_module, "get_docker_client", lambda: mock_client)

    res = admin_client.get("/api/stacks")
    assert res.status_code == 200
    stacks = res.json()["stacks"]
    assert len(stacks) == 1
    assert stacks[0]["name"] == "only-discovered"
    assert stacks[0]["compose_source"] == "discovered"
    assert stacks[0]["status"] == "stopped"
    assert stacks[0]["ports"] == [3000]


def test_stack_action_and_update_apply_return_503_500_on_error(admin_client, monkeypatch):
    store = app_module.store
    store.save_compose_stack("err-stack", "services:\n  app:\n    image: alpine\n")
    store.set_setting("safe_mode", "false")

    try:
        # 1. Docker unavailable -> 503 for stack action
        monkeypatch.setattr(app_module, "get_docker_client", lambda: None)
        res_stack_unavail = admin_client.post("/api/stacks/err-stack/action", json={"action": "up"})
        assert res_stack_unavail.status_code == 503

        # 2. Docker unavailable -> 503 for update/apply
        res_upd_unavail = admin_client.post("/api/apps/docker:web:80/tcp/update/apply")
        assert res_upd_unavail.status_code == 503

        # 3. Docker available, stack execution returns status == "error" -> 500
        monkeypatch.setattr(app_module, "get_docker_client", lambda: MagicMock())
        monkeypatch.setattr(
            docker_actions,
            "execute_stack_file_action",
            lambda *a, **kw: {"status": "error", "message": "compose failed", "output": "boom"},
        )
        res_stack_err = admin_client.post("/api/stacks/err-stack/action", json={"action": "up"})
        assert res_stack_err.status_code == 500

        # 4. Docker available, apply_image_update returns status == "error" -> 500
        monkeypatch.setattr(
            docker_actions,
            "apply_image_update",
            lambda *a, **kw: {"status": "error", "message": "pull failed"},
        )
        res_upd_err = admin_client.post("/api/apps/docker:web:80/tcp/update/apply")
        assert res_upd_err.status_code == 500
    finally:
        store.set_setting("safe_mode", "true")
        store.delete_compose_stack("err-stack")


# ---------------------------------------------------------------------------
# 4. Categories rules: label operators & blank value guard
# ---------------------------------------------------------------------------


def test_categories_label_operators_and_blank_value():
    app_data = {"image": "nginx", "labels": {"tier": "backend", "env": "production"}}

    # equals must NOT match substring
    assert match_rule(app_data, {"field": "label", "operator": "equals", "value": "back"}) is False
    assert match_rule(app_data, {"field": "label", "operator": "equals", "value": "backend"}) is True
    assert match_rule(app_data, {"field": "label", "operator": "equals", "value": "tier=backend"}) is True
    assert match_rule(app_data, {"field": "label", "operator": "equals", "value": "tier=back"}) is False

    # startswith
    assert match_rule(app_data, {"field": "label", "operator": "startswith", "value": "back"}) is True
    assert match_rule(app_data, {"field": "label", "operator": "startswith", "value": "end"}) is False

    # regex
    assert match_rule(app_data, {"field": "label", "operator": "regex", "value": r"^prod.*tion$"}) is True
    assert match_rule(app_data, {"field": "label", "operator": "regex", "value": r"^staging$"}) is False

    # Blank values must never match
    assert match_rule(app_data, {"field": "label", "operator": "contains", "value": ""}) is False
    assert match_rule(app_data, {"field": "label", "operator": "contains", "value": "   "}) is False
    assert match_rule(app_data, {"field": "image", "operator": "contains", "value": ""}) is False
    assert match_rule(app_data, {"field": "image", "operator": "contains", "value": None}) is False

    rules = [
        {"id": "blank", "category_id": "databases", "field": "image", "operator": "contains", "value": "   ", "priority": 1},
        {"id": "lbl", "category_id": "web", "field": "label", "operator": "equals", "value": "backend", "priority": 5},
    ]
    assert categorize_app(app_data, rules) == "web"


# ---------------------------------------------------------------------------
# 5. Discovery stable ID disambiguation (Docker multi-host-port & Host multi-bind)
# ---------------------------------------------------------------------------


def test_docker_multi_host_port_id_disambiguation(monkeypatch):
    c_single = MagicMock()
    c_single.id = "single1234567890"
    c_single.name = "solo"
    c_single.status = "running"
    c_single.image = MagicMock(tags=["nginx:alpine"])
    c_single.labels = {}
    c_single.attrs = {
        "Config": {"Image": "nginx:alpine"},
        "State": {"Status": "running"},
        "NetworkSettings": {
            "Ports": {"80/tcp": [{"HostIp": "0.0.0.0", "HostPort": "8080"}]}
        },
        "HostConfig": {},
    }

    c_multi = MagicMock()
    c_multi.id = "multi1234567890"
    c_multi.name = "proxy"
    c_multi.status = "running"
    c_multi.image = MagicMock(tags=["caddy:2"])
    c_multi.labels = {}
    c_multi.attrs = {
        "Config": {"Image": "caddy:2"},
        "State": {"Status": "running"},
        "NetworkSettings": {
            "Ports": {
                "80/tcp": [
                    {"HostIp": "0.0.0.0", "HostPort": "8081"},
                    {"HostIp": "127.0.0.1", "HostPort": "8082"},
                ],
                "443/tcp": [{"HostIp": "0.0.0.0", "HostPort": "8443"}],
            }
        },
        "HostConfig": {},
    }

    mock_client = MagicMock()
    mock_client.containers.list.return_value = [c_single, c_multi]
    monkeypatch.setattr(docker_src, "get_docker_client", lambda force_retry=False: mock_client)
    monkeypatch.setattr(docker_src, "_docker_available", True)

    apps = docker_src.discover_docker_containers()
    ids = {a["id"]: a for a in apps}

    # Single mapping keeps legacy ID
    assert "docker:solo:80/tcp" in ids
    assert "docker:proxy:443/tcp" in ids

    # Colliding 80/tcp mappings disambiguate with host_port->container_port
    assert "docker:proxy:8081->80/tcp" in ids
    assert "docker:proxy:8082->80/tcp" in ids
    assert "docker:proxy:80/tcp" not in ids

    # plan_port_change still resolves container_port from disambiguated ID
    mock_client.containers.get.return_value = c_multi
    monkeypatch.setattr("portly.backend.ports.get_docker_client", lambda: mock_client)
    plan = plan_port_change("docker:proxy:8081->80/tcp", 8081, "0.0.0.0", app_module.store)
    assert plan["valid"] is True
    assert plan["plan"]["target_container_port"] == "80/tcp"


def test_host_multi_bind_id_disambiguation(monkeypatch, tmp_path):
    import socket as pysock

    conn_all = SimpleNamespace(
        laddr=SimpleNamespace(ip="0.0.0.0", port=9123),
        type=pysock.SOCK_STREAM,
        status=host_src.psutil.CONN_LISTEN,
        pid=1001,
    )
    conn_lo = SimpleNamespace(
        laddr=SimpleNamespace(ip="127.0.0.1", port=9123),
        type=pysock.SOCK_STREAM,
        status=host_src.psutil.CONN_LISTEN,
        pid=1002,
    )
    conn_unique = SimpleNamespace(
        laddr=SimpleNamespace(ip="127.0.0.1", port=9124),
        type=pysock.SOCK_STREAM,
        status=host_src.psutil.CONN_LISTEN,
        pid=1003,
    )

    monkeypatch.setattr(host_src.psutil, "net_connections", lambda kind="inet": [conn_all, conn_lo, conn_unique])
    monkeypatch.setattr(
        host_src,
        "_get_process_info",
        lambda pid: {
            "name": "nginx" if pid in (1001, 1002) else "redis",
            "cmdline": "",
            "cwd": "",
            "cpu_percent": 0.0,
            "ram_mb": 10.0,
            "create_time": 1000.0,
        },
    )

    discovered = host_src.discover_host_ports()
    by_id = {d["id"]: d for d in discovered}
    assert "host:redis:9124/tcp" in by_id
    assert "host:nginx:9123/tcp@0.0.0.0" in by_id
    assert "host:nginx:9123/tcp@127.0.0.1" in by_id


# ---------------------------------------------------------------------------
# 6. Notifications: container_state deduplicated by container_id
# ---------------------------------------------------------------------------


def test_container_state_deduplicated_by_container_id(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "notif_dedup.db"))
    notifications._initialized = False
    notifications._previous_ports = {}
    notifications._previous_container_states = {}
    notifications._previous_conflicts = set()

    dispatched = []
    monkeypatch.setattr(
        notifications,
        "dispatch_webhook_async",
        lambda ev, msg, st, details=None: dispatched.append((ev, msg, details)),
    )

    apps_up = [
        {"id": "docker:web:80/tcp", "source": "docker", "container_id": "cid123456", "container_name": "web", "name": "web", "port": 8080, "proto": "tcp", "status": "up"},
        {"id": "docker:web:443/tcp", "source": "docker", "container_id": "cid123456", "container_name": "web", "name": "web", "port": 8443, "proto": "tcp", "status": "up"},
    ]
    notifications.detect_changes(apps_up, [], store)

    apps_down = [
        {**apps_up[0], "status": "down"},
        {**apps_up[1], "status": "down"},
    ]
    evts = notifications.detect_changes(apps_down, [], store)
    state_evts = [e for e in evts if e["type"] == "container_state"]
    state_webhooks = [d for d in dispatched if d[0] == "container_state"]
    assert len(state_evts) == 1
    assert len(state_webhooks) == 1


# ---------------------------------------------------------------------------
# 7. SSE auto-relock, audit actor, Bearer CSRF exemption, dynamic public_host
# ---------------------------------------------------------------------------


def test_safe_mode_auto_relock_broadcasts_sse(monkeypatch):
    store = app_module.store
    store.set_setting("safe_mode", "false")
    store.set_setting("auto_relock_seconds", "10")
    q = asyncio.Queue(maxsize=16)
    monkeypatch.setattr(app_module, "_sse_subscribers", [q])
    monkeypatch.setattr(app_module, "_safe_mode_unlocked_at", 1.0)

    try:
        relocked = app_module._auto_relock_safe_mode_if_expired()
        assert relocked is True
        assert store.get_setting("safe_mode", "true") == "true"
        assert not q.empty()
        payload = json.loads(q.get_nowait())
        assert payload["type"] == "update"
        assert payload["safe_mode"] is True
        assert payload["unlock_remaining_sec"] is None
    finally:
        store.set_setting("safe_mode", "true")
        app_module._safe_mode_unlocked_at = None


def test_audit_actor_propagated_for_exec_port_and_deploy(monkeypatch):
    store = app_module.store
    monkeypatch.setattr(store, "get_user_count", lambda: 1)
    token = auth.create_session("u_actor", "bob_ops", role="admin")
    store.set_setting("safe_mode", "false")

    seen_actors = {}

    def _mock_exec(cname, cmd, store=None, timeout=10, actor="system"):
        seen_actors["exec"] = actor
        return {"exit_code": 0, "output": "ok", "duration_ms": 1.0, "timed_out": False, "truncated": False}

    def _mock_port_change(cname, hp, cp, bind, st, actor="system"):
        seen_actors["port"] = actor
        return {"status": "updated"}

    def _mock_deploy(**kwargs):
        seen_actors["deploy"] = kwargs.get("actor")
        return {"status": "deployed", "container": kwargs["name"], "id": "abc"}

    monkeypatch.setattr(docker_actions, "exec_in_container", _mock_exec)
    monkeypatch.setattr(docker_actions, "apply_port_change_docker", _mock_port_change)
    monkeypatch.setattr(docker_actions, "deploy_container", _mock_deploy)
    monkeypatch.setattr(
        app_module,
        "plan_port_change",
        lambda *a, **kw: {"valid": True, "error": "", "plan": {"type": "docker", "container_name": "web", "target_container_port": "80/tcp"}},
    )

    c = TestClient(app_module.app)
    c.cookies.set("portly_session", token)
    try:
        r1 = c.post("/api/apps/docker:web:80/tcp/exec", json={"command": "ls"})
        assert r1.status_code == 200
        r2 = c.post("/api/apps/docker:web:80/tcp/port?apply=true", json={"host_port": 8085, "bind": "0.0.0.0"})
        assert r2.status_code == 200
        r3 = c.post("/api/docker/containers/deploy", json={"image": "nginx:alpine", "name": "web2"})
        assert r3.status_code == 200

        assert seen_actors == {"exec": "bob_ops", "port": "bob_ops", "deploy": "bob_ops"}
    finally:
        store.set_setting("safe_mode", "true")
        auth.revoke_session(token)


def test_bearer_csrf_exemption_and_dynamic_public_host(monkeypatch):
    store = app_module.store
    monkeypatch.delenv("PORTLY_TESTING", raising=False)
    monkeypatch.setattr(store, "get_user_count", lambda: 1)
    token = auth.create_session("u_bearer", "bearer_admin", role="admin")
    c = TestClient(app_module.app)
    c_cookie = TestClient(app_module.app)
    c_cookie.cookies.set("portly_session", token)

    try:
        # 1. Cookie-only without Origin/Referer is STILL blocked outside PORTLY_TESTING
        res_cookie = c_cookie.post(
            "/api/apps/reorder",
            json={"app_ids": []},
        )
        assert res_cookie.status_code == 403
        assert res_cookie.json()["code"] == "CSRF_DETECTED"

        # 2. Bogus Bearer + cookie without Origin/Referer is STILL blocked
        res_bogus_plus_cookie = c_cookie.post(
            "/api/apps/reorder",
            json={"app_ids": []},
            headers={"Authorization": "Bearer bogus_token"},
        )
        assert res_bogus_plus_cookie.status_code == 403
        assert res_bogus_plus_cookie.json()["code"] == "CSRF_DETECTED"

        # 3. Valid Bearer without Origin/Referer succeeds
        res_bearer = c.post(
            "/api/apps/reorder",
            json={"app_ids": []},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res_bearer.status_code == 200

        # 4. Dynamic public_host updates CORS and CSRF allowed origins at runtime
        res_set = c.patch(
            "/api/settings",
            json={"public_host": "dynamic.portly.test"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res_set.status_code == 200

        res_opt = c.options(
            "/api/apps",
            headers={
                "Origin": "https://dynamic.portly.test",
                "Access-Control-Request-Method": "POST",
                "Host": "dynamic.portly.test",
            },
        )
        assert res_opt.headers.get("access-control-allow-origin") == "https://dynamic.portly.test"

        res_csrf_pub = c_cookie.post(
            "/api/apps/reorder",
            json={"app_ids": []},
            headers={
                "Origin": "https://dynamic.portly.test",
                "Host": "dynamic.portly.test",
            },
        )
        assert res_csrf_pub.status_code == 200
    finally:
        store.set_setting("public_host", "")
        app_module._invalidate_public_host_cache()
        auth.revoke_session(token)


# ---------------------------------------------------------------------------
# 8. CLI start/stop for host processes
# ---------------------------------------------------------------------------


def test_cli_host_start_and_stop(monkeypatch, capsys):
    host_app = {
        "id": "host:myproc:9988/tcp",
        "name": "myproc",
        "source": "host",
        "port": 9988,
        "pid": 42424,
    }
    monkeypatch.setattr(cli, "merge_discovered_apps", lambda store: ([host_app], []))

    called = {"kill": None, "custom_stop": 0, "custom_start": 0}
    monkeypatch.setattr(
        process_actions,
        "kill_host_process",
        lambda pid, store: called.__setitem__("kill", pid) or {"status": "killed", "pid": pid},
    )
    monkeypatch.setattr(
        process_actions,
        "stop_custom_app",
        lambda *a, **kw: called.__setitem__("custom_stop", called["custom_stop"] + 1),
    )
    monkeypatch.setattr(
        process_actions,
        "start_custom_app",
        lambda *a, **kw: called.__setitem__("custom_start", called["custom_start"] + 1),
    )

    # stop host process -> calls kill_host_process, NOT stop_custom_app
    monkeypatch.setattr(sys, "argv", ["portly", "stop", "myproc"])
    cli.main()
    assert called["kill"] == 42424
    assert called["custom_stop"] == 0

    # start host process -> exits with 1 cleanly, NOT start_custom_app
    monkeypatch.setattr(sys, "argv", ["portly", "start", "myproc"])
    with pytest.raises(SystemExit) as exc:
        cli.main()
    assert exc.value.code == 1
    assert called["custom_start"] == 0
