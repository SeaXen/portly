"""Tests for Docker port safety: bind-only planning, NetworkMode & network attachment,
rollback snapshot ordering & Running verification, and custom app bind persistence + rollback."""

from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from portly.backend import app as app_module
from portly.backend import ports
from portly.backend.actions import docker_actions, process_actions
from portly.backend.discovery import merge as merge_mod
from portly.backend.store import Store


class FakeContainer:
    def __init__(
        self,
        name="webapp",
        image="nginx:alpine",
        network_mode="bridge",
        networks=None,
        port_bindings=None,
        running=True,
    ):
        self.name = name
        self.id = "abcdef1234567890"
        self.status = "running" if running else "exited"
        if port_bindings is None:
            port_bindings = {"80/tcp": [{"HostIp": "0.0.0.0", "HostPort": "8080"}]}
        if networks is None:
            networks = {network_mode or "bridge": {}}
        self.attrs = {
            "Id": self.id,
            "Name": f"/{name}",
            "Config": {
                "Image": image,
                "Env": ["FOO=BAR"],
                "Cmd": ["nginx", "-g", "daemon off;"],
                "Entrypoint": ["/docker-entrypoint.sh"],
                "Labels": {"com.example": "test"},
                "User": "1000",
                "WorkingDir": "/var/www",
            },
            "HostConfig": {
                "NetworkMode": network_mode,
                "PortBindings": port_bindings,
                "Binds": ["/host/data:/container/data:rw"],
                "RestartPolicy": {"Name": "always"},
            },
            "NetworkSettings": {
                "Ports": port_bindings,
                "Networks": networks,
            },
            "Mounts": [],
            "State": {
                "Status": "running" if running else "exited",
                "Running": running,
                "ExitCode": 0 if running else 1,
            },
        }
        self.stopped = False
        self.removed = False
        self.started = False
        self.reloaded = False

    def start(self):
        self.started = True

    def stop(self, timeout=10):
        self.stopped = True

    def remove(self, v=False, force=False):
        self.removed = True

    def rename(self, new_name):
        self.name = new_name

    def reload(self):
        self.reloaded = True


def test_plan_port_change_allows_bind_only_edit_for_docker_owned_port(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "bind_only.db"))
    fake_c = FakeContainer(
        name="web",
        port_bindings={"80/tcp": [{"HostIp": "0.0.0.0", "HostPort": "8080"}]},
    )
    mock_client = MagicMock()
    mock_client.containers.get.return_value = fake_c

    monkeypatch.setattr(ports, "get_docker_client", lambda: mock_client)
    # Simulate OS/Docker reporting 8080 as currently bound (because this container owns it).
    monkeypatch.setattr(
        ports,
        "check_port_availability",
        lambda p, b, proto="tcp", store=None: {
            "free": False,
            "available": False,
            "used_by": f"Port {p} (TCP) is already bound on {b}",
        },
    )

    # 1. Without explicit current_port: inferred from target container's PortBindings
    res_inferred = ports.plan_port_change("docker:web:80/tcp", 8080, "127.0.0.1", store)
    assert res_inferred["valid"] is True
    assert res_inferred["plan"]["bind"] == "127.0.0.1"
    assert res_inferred["plan"]["new_host_port"] == 8080

    # 2. With explicit current_port keyword argument
    res_explicit = ports.plan_port_change(
        "docker:web:80/tcp", 8080, "127.0.0.1", store, current_port=8080
    )
    assert res_explicit["valid"] is True

    # 3. Changing to a different busy port is still rejected
    res_diff = ports.plan_port_change("docker:web:80/tcp", 8081, "127.0.0.1", store)
    assert res_diff["valid"] is False
    assert "not free" in res_diff["error"]

    # 4. Invalid bind IP is still rejected even on the same port
    res_bad_bind = ports.plan_port_change("docker:web:80/tcp", 8080, "999.999.999.999", store)
    assert res_bad_bind["valid"] is False

    # 5. Unmanaged host processes remain unsupported even when current_port matches
    res_host = ports.plan_port_change("host:python:8080", 8080, "127.0.0.1", store, current_port=8080)
    assert res_host["valid"] is False
    assert "unmanaged host processes" in res_host["error"]


def test_plan_port_change_allows_bind_only_edit_for_custom_app(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "bind_custom.db"))
    store.upsert_custom_app("api", "Custom API", "0.0.0.0", 4000)

    monkeypatch.setattr(
        ports,
        "check_port_availability",
        lambda p, b, proto="tcp", store=None: {"free": False, "used_by": "Bound on 0.0.0.0"},
    )

    res = ports.plan_port_change("custom:api", 4000, "127.0.0.1", store)
    assert res["valid"] is True
    assert res["plan"]["type"] == "custom"
    assert res["plan"]["bind"] == "127.0.0.1"


def test_apply_port_change_preserves_network_mode_and_compose_aliases(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "net_single.db"))
    store.set_setting("safe_mode", "false")

    fake_old = FakeContainer(
        name="compose_web",
        network_mode="myproj_default",
        networks={
            "myproj_default": {"Aliases": ["web", "abcdef123456"]},
            "backend_net": {"Aliases": ["web-api"]},
        },
    )
    fake_new = FakeContainer(name="compose_web", network_mode="myproj_default")

    primary_net = MagicMock()
    secondary_net = MagicMock()
    mock_client = MagicMock()
    mock_client.containers.get.return_value = fake_old
    mock_client.containers.run.return_value = fake_new
    mock_client.networks.get.side_effect = lambda n: primary_net if n == "myproj_default" else secondary_net

    monkeypatch.setattr(docker_actions, "get_docker_client", lambda: mock_client)
    monkeypatch.setattr(docker_actions.time, "sleep", lambda _s: None)

    res = docker_actions.apply_port_change_docker("compose_web", 8090, "80/tcp", "127.0.0.1", store)
    assert res["status"] == "recreated"

    call_kwargs = mock_client.containers.run.call_args[1]
    assert call_kwargs["network_mode"] == "myproj_default"

    # Compose service alias "web" is restored without passing stale container short-ID.
    primary_net.disconnect.assert_called_once_with(fake_new)
    primary_net.connect.assert_called_once_with(fake_new, aliases=["web"])
    secondary_net.connect.assert_called_once_with(fake_new, aliases=["web-api"])


def test_apply_port_change_restores_original_if_secondary_network_attach_fails(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "net_fail.db"))
    store.set_setting("safe_mode", "false")

    fake_old = FakeContainer(
        name="compose_web",
        network_mode="myproj_default",
        networks={"myproj_default": {}, "missing_net": {}},
    )
    fake_new = FakeContainer(name="compose_web", network_mode="myproj_default")

    def fake_get_net(name):
        if name == "missing_net":
            net = MagicMock()
            net.connect.side_effect = RuntimeError("network missing_net not found")
            return net
        return MagicMock()

    mock_client = MagicMock()
    mock_client.containers.get.return_value = fake_old
    mock_client.containers.run.return_value = fake_new
    mock_client.networks.get.side_effect = fake_get_net

    monkeypatch.setattr(docker_actions, "get_docker_client", lambda: mock_client)

    with pytest.raises(RuntimeError, match="Failed to apply port change"):
        docker_actions.apply_port_change_docker("compose_web", 8090, "80/tcp", "0.0.0.0", store)

    assert fake_old.removed is False
    assert fake_old.name == "compose_web"
    assert fake_old.started is True


def test_apply_multi_port_and_rollback_preserve_network_mode(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "net_multi_rb.db"))
    store.set_setting("safe_mode", "false")

    fake_old = FakeContainer(
        name="multi_svc",
        network_mode="app_isolated_net",
        networks={"app_isolated_net": {}},
        port_bindings={
            "80/tcp": [{"HostIp": "0.0.0.0", "HostPort": "8080"}],
            "443/tcp": [{"HostIp": "0.0.0.0", "HostPort": "8443"}],
        },
    )
    fake_new = FakeContainer(name="multi_svc", network_mode="app_isolated_net")

    mock_client = MagicMock()
    mock_client.containers.get.return_value = fake_old
    mock_client.containers.run.return_value = fake_new

    monkeypatch.setattr(docker_actions, "get_docker_client", lambda: mock_client)
    monkeypatch.setattr(docker_actions.time, "sleep", lambda _s: None)

    docker_actions.apply_multi_port_change_docker(
        "multi_svc",
        [
            {"container_port": "80/tcp", "host_port": 9080, "bind": "127.0.0.1"},
            {"container_port": "443/tcp", "host_port": 9443, "bind": "127.0.0.1"},
        ],
        store,
    )
    multi_kwargs = mock_client.containers.run.call_args[1]
    assert multi_kwargs["network_mode"] == "app_isolated_net"

    # Now rollback and confirm NetworkMode is also preserved from snapshot
    mock_client.containers.run.reset_mock()
    fake_cur = FakeContainer(name="multi_svc", network_mode="app_isolated_net")
    fake_rb = FakeContainer(name="multi_svc", network_mode="app_isolated_net")
    mock_client.containers.get.return_value = fake_cur
    mock_client.containers.run.return_value = fake_rb

    rb_res = docker_actions.rollback_port_change_docker("docker:multi_svc:80/tcp", store)
    assert rb_res["status"] == "rolled_back"
    rb_kwargs = mock_client.containers.run.call_args[1]
    assert rb_kwargs["network_mode"] == "app_isolated_net"


def test_rollback_picks_newest_snapshot_between_single_and_multi(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "rb_order.db"))
    store.set_setting("safe_mode", "false")

    # Save single-port snapshot first, then multi-port snapshot with newer created_at
    store.save_port_snapshot(
        "docker:app:80/tcp",
        8080,
        8081,
        {"image": "nginx:latest", "ports": {"80/tcp": [{"HostIp": "0.0.0.0", "HostPort": "8080"}]}, "env": []},
    )
    store.save_port_snapshot(
        "docker:app:multi",
        8081,
        9081,
        {"image": "nginx:latest", "ports": {"80/tcp": [{"HostIp": "127.0.0.1", "HostPort": "8081"}]}, "env": []},
    )
    with store._get_connection() as conn:
        conn.execute("UPDATE port_snapshots SET created_at = 100.0 WHERE app_id = ?", ("docker:app:80/tcp",))
        conn.execute("UPDATE port_snapshots SET created_at = 200.0 WHERE app_id = ?", ("docker:app:multi",))
        conn.commit()

    mock_client = MagicMock()
    mock_client.containers.get.return_value = FakeContainer("app", "nginx:latest")
    mock_client.containers.run.return_value = FakeContainer("app", "nginx:latest")
    monkeypatch.setattr(docker_actions, "get_docker_client", lambda: mock_client)
    monkeypatch.setattr(docker_actions.time, "sleep", lambda _s: None)

    res = docker_actions.rollback_port_change_docker("docker:app:80/tcp", store)
    assert res["port"] == 8081
    call_kwargs = mock_client.containers.run.call_args[1]
    assert call_kwargs["ports"] == {"80/tcp": [{"HostIp": "127.0.0.1", "HostPort": "8081"}]}
    assert store.get_port_snapshot("docker:app:multi") is None

    # Reverse order: single-port snapshot is newer than multi-port snapshot
    store.save_port_snapshot(
        "docker:app2:80/tcp",
        7001,
        7002,
        {"image": "nginx:latest", "ports": {"80/tcp": [{"HostIp": "0.0.0.0", "HostPort": "7001"}]}, "env": []},
    )
    store.save_port_snapshot(
        "docker:app2:multi",
        7000,
        7001,
        {"image": "nginx:latest", "ports": {"80/tcp": [{"HostIp": "0.0.0.0", "HostPort": "7000"}]}, "env": []},
    )
    with store._get_connection() as conn:
        conn.execute("UPDATE port_snapshots SET created_at = 300.0 WHERE app_id = ?", ("docker:app2:80/tcp",))
        conn.execute("UPDATE port_snapshots SET created_at = 150.0 WHERE app_id = ?", ("docker:app2:multi",))
        conn.commit()

    mock_client.containers.run.reset_mock()
    mock_client.containers.get.return_value = FakeContainer("app2", "nginx:latest")
    mock_client.containers.run.return_value = FakeContainer("app2", "nginx:latest")

    res2 = docker_actions.rollback_port_change_docker("docker:app2:80/tcp", store)
    assert res2["port"] == 7001
    assert store.get_port_snapshot("docker:app2:80/tcp") is None


def test_rollback_verifies_running_state_and_restores_on_crash(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "rb_verify.db"))
    store.set_setting("safe_mode", "false")

    app_id = "docker:crashy:80/tcp"
    store.save_port_snapshot(
        app_id,
        8080,
        8081,
        {"image": "nginx:latest", "ports": {"80/tcp": [{"HostIp": "0.0.0.0", "HostPort": "8080"}]}, "env": []},
    )

    fake_cur = FakeContainer("crashy", "nginx:latest")
    fake_rb_crashed = FakeContainer("crashy", "nginx:latest", running=False)

    mock_client = MagicMock()
    mock_client.containers.get.return_value = fake_cur
    mock_client.containers.run.return_value = fake_rb_crashed
    monkeypatch.setattr(docker_actions, "get_docker_client", lambda: mock_client)
    monkeypatch.setattr(docker_actions.time, "sleep", lambda _s: None)

    with pytest.raises(RuntimeError, match="Rollback failed"):
        docker_actions.rollback_port_change_docker(app_id, store)

    assert fake_rb_crashed.reloaded is True
    # Backup container must be preserved, renamed back, and restarted; snapshot kept.
    assert fake_cur.removed is False
    assert fake_cur.name == "crashy"
    assert fake_cur.started is True
    assert store.get_port_snapshot(app_id) is not None


def test_custom_app_port_change_persists_bind_and_rolls_back_db_on_restart_error(tmp_path, monkeypatch):
    local_store = Store(str(tmp_path / "custom_rb.db"))
    local_store.set_setting("safe_mode", "false")
    local_store.upsert_custom_app(
        "svc1",
        "My Custom Svc",
        "0.0.0.0",
        4100,
        start_cmd="python -m http.server {port}",
        env={"API_KEY": "secret"},
    )

    monkeypatch.setattr(app_module, "store", local_store)
    monkeypatch.setattr(
        ports,
        "check_port_availability",
        lambda p, b, proto="tcp", store=None: {"free": True, "used_by": ""},
    )

    client = TestClient(app_module.app)

    # 1. Successful bind + port change persists bind in store and discovery merge
    monkeypatch.setattr(process_actions, "restart_custom_app", lambda *a, **k: {"status": "started"})
    res_ok = client.post(
        "/api/apps/custom:svc1/port?apply=true",
        json={"host_port": 4101, "bind": "127.0.0.1"},
    )
    assert res_ok.status_code == 200
    saved = local_store.get_custom_app("svc1")
    assert saved["port"] == 4101
    assert saved["host"] == "127.0.0.1"
    assert saved["env"] == {"API_KEY": "secret"}

    monkeypatch.setattr(merge_mod, "discover_host_ports", lambda: [])
    monkeypatch.setattr(merge_mod, "discover_docker_containers", lambda: [])
    merged_apps, _ = merge_mod.merge_discovered_apps(local_store)
    merged = next(a for a in merged_apps if a["id"] == "custom:svc1")
    assert merged["port"] == 4101
    assert merged["bind"] == "127.0.0.1"

    # 2. Failed restart rolls back port and bind in DB
    def fail_restart(*args, **kwargs):
        raise RuntimeError("bind permission denied")

    monkeypatch.setattr(process_actions, "restart_custom_app", fail_restart)
    res_fail = client.post(
        "/api/apps/custom:svc1/port?apply=true",
        json={"host_port": 4102, "bind": "0.0.0.0"},
    )
    assert res_fail.status_code == 500
    assert res_fail.json()["detail"]["code"] == "RESTART_FAILED"

    rolled_back = local_store.get_custom_app("svc1")
    assert rolled_back["port"] == 4101
    assert rolled_back["host"] == "127.0.0.1"
    assert rolled_back["env"] == {"API_KEY": "secret"}


def test_custom_app_port_change_omitting_bind_preserves_host(tmp_path, monkeypatch):
    local_store = Store(str(tmp_path / "custom_remote.db"))
    local_store.set_setting("safe_mode", "false")
    local_store.upsert_custom_app(
        "remote1",
        "Remote Custom Svc",
        "10.0.0.5",
        8080,
    )

    monkeypatch.setattr(app_module, "store", local_store)
    monkeypatch.setattr(
        ports,
        "check_port_availability",
        lambda p, b, proto="tcp", store=None: {"free": True, "used_by": ""},
    )

    client = TestClient(app_module.app)
    res = client.post(
        "/api/apps/custom:remote1/port?apply=true",
        json={"host_port": 8081},
    )
    assert res.status_code == 200
    assert res.json()["new_port"] == 8081
    assert res.json()["bind"] == "10.0.0.5"

    saved = local_store.get_custom_app("remote1")
    assert saved["port"] == 8081
    assert saved["host"] == "10.0.0.5"

