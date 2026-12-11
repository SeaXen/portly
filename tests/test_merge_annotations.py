"""Integration test verifying merge_discovered_apps adds Task 2.1/2.2/2.3 annotations."""

from portly.backend.discovery import merge
from portly.backend.store import Store


def test_merge_adds_fields(tmp_path, monkeypatch):
    store = Store(db_path=str(tmp_path / "m.db"))
    monkeypatch.setattr(
        merge,
        "discover_host_ports",
        lambda: [
            {"id": "host:sshd:22/tcp", "source": "host", "name": "sshd", "process_name": "sshd", "port": 22, "proto": "tcp", "bind": "0.0.0.0", "pid": 100, "status": "up"},
            {"id": "host:python3:8000/tcp", "source": "host", "name": "python3", "process_name": "python3", "port": 8000, "proto": "tcp", "bind": "127.0.0.1", "pid": 200, "cmdline": "python3 -m http.server 8000", "status": "up"},
        ],
    )
    monkeypatch.setattr(merge, "discover_docker_containers", lambda: [])
    apps, _conflicts = merge.merge_discovered_apps(store)
    assert len(apps) == 2
    for a in apps:
        assert "display_name" in a and a["display_name"]
        assert "group_id" in a and a["group_id"]
        assert "is_system_port" in a


def test_public_host_used_in_open_url(tmp_path, monkeypatch):
    store = Store(db_path=str(tmp_path / "pub.db"))
    monkeypatch.setattr(
        merge,
        "discover_host_ports",
        lambda: [
            {"id": "host:grafana:3000/tcp", "source": "host", "name": "grafana", "process_name": "grafana", "port": 3000, "proto": "tcp", "bind": "0.0.0.0", "pid": 201, "status": "up"},
        ],
    )
    monkeypatch.setattr(merge, "discover_docker_containers", lambda: [])
    apps, _ = merge.merge_discovered_apps(store, public_host="192.168.1.50")
    assert apps[0]["open_url"] == "http://192.168.1.50:3000"
