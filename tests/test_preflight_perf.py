"""Performance and correctness tests for single-snapshot preflight collision checking."""

import asyncio
from unittest.mock import MagicMock

from portly.backend import ports
from portly.backend.store import Store


def test_check_preflight_8_ports_scans_once(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "preflight_perf.db"))
    host_calls = 0
    docker_list_calls = 0

    def fake_discover_host():
        nonlocal host_calls
        host_calls += 1
        return [
            {"port": 19101, "proto": "tcp", "name": "svc1", "pid": 1001},
            {"port": 19103, "proto": "tcp", "name": "svc3", "pid": 1003},
            {"port": 19105, "proto": "tcp", "name": "svc5", "pid": 1005},
            {"port": 19107, "proto": "tcp", "name": "svc7", "pid": 1007},
        ]

    mock_container = MagicMock()
    mock_container.name = "busy_container"
    mock_container.status = "running"
    mock_container.attrs = {
        "NetworkSettings": {"Ports": {"80/tcp": [{"HostIp": "0.0.0.0", "HostPort": "19102"}]}},
        "HostConfig": {},
    }

    class FakeContainers:
        def list(self, all=True):
            nonlocal docker_list_calls
            docker_list_calls += 1
            return [mock_container]

    fake_client = MagicMock()
    fake_client.containers = FakeContainers()

    monkeypatch.setattr(ports, "discover_host_ports", fake_discover_host)
    monkeypatch.setattr(ports, "is_docker_available", lambda: (True, ""))
    monkeypatch.setattr(ports, "get_docker_client", lambda: fake_client)
    monkeypatch.setattr(ports, "can_bind_port", lambda port, bind_ip="0.0.0.0", proto="tcp": (True, ""))

    res = ports.check_preflight_collisions(
        ports=[19101, 19102, 19103, 19104, 19105, 19106, 19107, 19108],
        store=store,
    )

    assert res["ports_found"] == 8
    assert res["has_conflicts"] is True
    assert len(res["collisions"]) == 5
    assert host_calls == 1
    assert docker_list_calls == 1


def test_check_preflight_respects_reserved_ports_in_suggestions(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "preflight_reserved.db"))
    store.create_port_reservation({
        "id": "res_19202",
        "port": 19202,
        "proto": "tcp",
        "name": "Reserved DB",
        "service": "postgres",
        "description": "",
        "created_by": "admin",
    })
    store.create_port_reservation({
        "id": "res_19203",
        "port": 19203,
        "proto": "tcp",
        "name": "Reserved Redis",
        "service": "redis",
        "description": "",
        "created_by": "admin",
    })

    monkeypatch.setattr(
        ports,
        "discover_host_ports",
        lambda: [{"port": 19201, "proto": "tcp", "name": "occupied", "pid": 2001}],
    )
    monkeypatch.setattr(ports, "is_docker_available", lambda: (False, ""))
    monkeypatch.setattr(ports, "can_bind_port", lambda port, bind_ip="0.0.0.0", proto="tcp": (True, ""))

    res = ports.check_preflight_collisions(ports=[19201], store=store)

    assert res["has_conflicts"] is True
    detail = res["details"][0]
    assert detail["available"] is False
    # 19202 and 19203 are reserved; suggestion must skip both.
    assert detail["suggested_port"] == 19204


def test_check_preflight_accepts_explicit_snapshot(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "preflight_snap.db"))
    host_calls = 0

    def fail_discover():
        nonlocal host_calls
        host_calls += 1
        raise AssertionError("discover_host_ports should not be called when snapshot is supplied")

    monkeypatch.setattr(ports, "discover_host_ports", fail_discover)
    monkeypatch.setattr(ports, "is_docker_available", lambda: (False, ""))
    monkeypatch.setattr(ports, "can_bind_port", lambda port, bind_ip="0.0.0.0", proto="tcp": (True, ""))

    snap = {
        "reservations": [{"port": 19302, "proto": "tcp", "name": "Planned Svc", "service": "api"}],
        "host_ports": [{"port": 19301, "proto": "tcp", "name": "nginx", "pid": 3001}],
        "docker_containers": [],
    }
    res = ports.check_preflight_collisions(ports=[19301, 19302, 19304], store=store, snapshot=snap)

    assert host_calls == 0
    assert res["ports_found"] == 3
    assert len(res["collisions"]) == 2
    assert res["details"][0]["suggested_port"] == 19303
    assert res["details"][1]["reserved"] is True
    assert res["details"][2]["available"] is True


def test_preflight_endpoint_does_not_block_event_loop(monkeypatch):
    import threading
    from portly.backend import app as app_module

    gate = threading.Event()

    def slow_preflight(**kwargs):
        assert gate.wait(timeout=0.5), "Event loop was blocked by sync preflight call"
        return {
            "ports_found": 1,
            "has_conflicts": False,
            "has_collision": False,
            "valid": True,
            "collisions": [],
            "ports": [{"port": 19400, "proto": "tcp", "bind": "0.0.0.0"}],
            "checked_ports": [19400],
            "details": [],
            "summary": "1 ports checked, 0 collision(s)",
        }

    monkeypatch.setattr(app_module, "check_preflight_collisions", slow_preflight)

    async def _run():
        async def ticker():
            await asyncio.sleep(0.02)
            gate.set()

        task = asyncio.create_task(ticker())
        res = await app_module.preflight_port_collisions_endpoint(
            app_module.PreflightModel(ports=[19400]),
            user={"role": "admin", "username": "admin"},
        )
        await task
        assert res["valid"] is True

    asyncio.run(_run())


def test_ports_and_snapshot_endpoints_do_not_block_event_loop(monkeypatch):
    import threading
    from portly.backend import app as app_module

    async def _assert_nonblocking(patch_target: str, coro_factory):
        gate = threading.Event()
        called = False

        def blocking_stub(*args, **kwargs):
            nonlocal called
            called = True
            assert gate.wait(timeout=0.5), f"Event loop blocked by {patch_target}"
            if patch_target == "check_port_availability":
                return {"free": True, "available": True, "used_by": ""}
            if patch_target == "suggest_free_ports":
                return [19501]
            if patch_target == "plan_port_change":
                return {"valid": True, "error": "", "plan": {"type": "custom", "name": "demo"}}
            if patch_target == "get_docker_client":
                return None
            return {}

        monkeypatch.setattr(app_module, patch_target, blocking_stub)

        async def ticker():
            await asyncio.sleep(0.02)
            gate.set()

        task = asyncio.create_task(ticker())
        try:
            await coro_factory()
        finally:
            await task
        assert called is True, f"{patch_target} was never invoked"

    async def _run_all():
        await _assert_nonblocking(
            "check_port_availability",
            lambda: app_module.check_port_endpoint(port=19500, bind="0.0.0.0", user={"role": "admin"}),
        )
        await _assert_nonblocking(
            "suggest_free_ports",
            lambda: app_module.suggest_ports_endpoint(start=19500, count=1, bind="0.0.0.0", user={"role": "admin"}),
        )
        await _assert_nonblocking(
            "plan_port_change",
            lambda: app_module.change_port_endpoint(
                app_id="custom:demo",
                data=app_module.PortChangeModel(host_port=19502, bind="0.0.0.0"),
                apply=False,
                user={"role": "admin", "username": "admin"},
            ),
        )
        await _assert_nonblocking(
            "get_docker_client",
            lambda: app_module.list_compose_stacks_endpoint(user={"role": "admin"}),
        )
        await _assert_nonblocking(
            "collect_snapshot",
            lambda: app_module._real_refresh_discovery(),
        )

    monkeypatch.setattr(app_module, "_refresh_seq", 0)
    monkeypatch.setattr(app_module, "_refresh_done_seq", 0)
    monkeypatch.setattr(app_module, "merge_discovered_apps", lambda s, h="": ([], []))
    monkeypatch.setattr(app_module, "detect_changes", lambda a, c, s: [])
    asyncio.run(_run_all())
