"""Tests for system port flagging and conflict preservation (Task 2.2)."""

from portly.backend.discovery import merge
from portly.backend.store import Store
from portly.backend.system_ports import DEFAULT_SYSTEM_PORTS, is_system_port


def test_sshd_22_is_system():
    assert 22 in DEFAULT_SYSTEM_PORTS
    assert is_system_port({"source": "host", "port": 22, "pinned": False}) is True


def test_smbd_445_is_system():
    assert is_system_port({"source": "host", "port": 445, "pinned": False}) is True
    assert is_system_port({"source": "host", "port": 139, "pinned": False}) is True


def test_web_on_port_22_is_not_system():
    assert is_system_port({"source": "host", "port": 22, "pinned": False, "is_web": True}) is False


def test_pinned_system_port_is_visible():
    assert is_system_port({"source": "host", "port": 22, "pinned": True}) is False


def test_custom_app_never_system():
    assert is_system_port({"source": "custom", "port": 22, "pinned": False}) is False


def test_docker_container_on_53_not_system():
    assert is_system_port({"source": "docker", "port": 53, "pinned": False}) is False


def test_extra_ports_honoured():
    assert is_system_port({"source": "host", "port": 9999, "pinned": False}, extra=frozenset({9999})) is True
    assert is_system_port({"source": "host", "port": 9999, "pinned": False}) is False


def test_system_ports_still_conflict(tmp_path, monkeypatch):
    store = Store(db_path=str(tmp_path / "sys_conf.db"))
    monkeypatch.setattr(
        merge,
        "discover_host_ports",
        lambda: [
            {"id": "host:dnsmasq:53/tcp", "source": "host", "name": "dnsmasq", "process_name": "dnsmasq", "port": 53, "proto": "tcp", "bind": "0.0.0.0", "pid": 101, "status": "up"},
            {"id": "host:coredns:53/tcp", "source": "host", "name": "coredns", "process_name": "coredns", "port": 53, "proto": "tcp", "bind": "0.0.0.0", "pid": 102, "status": "up"},
        ],
    )
    monkeypatch.setattr(merge, "discover_docker_containers", lambda: [])
    apps, conflicts = merge.merge_discovered_apps(store)
    assert len(conflicts) == 1
    assert conflicts[0]["port"] == 53
    assert all(a["is_system_port"] is True for a in apps)
