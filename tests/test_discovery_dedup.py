"""Tests for discovery deduplication, container-PID reconciliation, and noise filtering."""

from types import SimpleNamespace
from unittest.mock import MagicMock

from portly.backend.discovery import docker_src, host, merge
from portly.backend.store import Store


def test_host_discovery_deduplicates_multi_interface_same_pid(monkeypatch):
    conns = [
        SimpleNamespace(
            laddr=SimpleNamespace(ip=ip, port=6881),
            type=host.socket.SOCK_STREAM,
            status=host.psutil.CONN_LISTEN,
            pid=6065,
        )
        for ip in ("0.0.0.0", "::", "127.0.0.1", "192.168.0.222", "fe80::1", "fe80::2", "172.17.0.1")
    ]
    monkeypatch.setattr(host.psutil, "net_connections", lambda kind="inet": conns)
    monkeypatch.setattr(
        host,
        "_get_process_info",
        lambda pid: {
            "name": "qbittorrent-nox",
            "cmdline": "/usr/bin/qbittorrent-nox",
            "cwd": "/config",
            "cpu_percent": 1.2,
            "ram_mb": 120.0,
            "create_time": 1000.0,
        },
    )
    monkeypatch.setattr(host, "_get_container_id_for_pid", lambda pid: "")

    res = host.discover_host_ports()
    assert len(res) == 1
    assert res[0]["port"] == 6881
    assert res[0]["bind"] == "0.0.0.0"
    assert res[0]["pid"] == 6065


def test_host_discovery_filters_os_ide_noise_and_ephemeral_udp(monkeypatch):
    conns = [
        # Noise TCP processes
        SimpleNamespace(laddr=SimpleNamespace(ip="127.0.0.1", port=39359), type=host.socket.SOCK_STREAM, status=host.psutil.CONN_LISTEN, pid=101),
        SimpleNamespace(laddr=SimpleNamespace(ip="127.0.0.1", port=34565), type=host.socket.SOCK_STREAM, status=host.psutil.CONN_LISTEN, pid=102),
        # Ephemeral UDP client socket
        SimpleNamespace(laddr=SimpleNamespace(ip="0.0.0.0", port=39030), type=host.socket.SOCK_DGRAM, status="", pid=103),
        # Real web app
        SimpleNamespace(laddr=SimpleNamespace(ip="0.0.0.0", port=8084), type=host.socket.SOCK_STREAM, status=host.psutil.CONN_LISTEN, pid=104),
    ]
    proc_map = {
        101: {"name": "node-MainThread", "cmdline": "code", "cwd": "", "cpu_percent": 0.0, "ram_mb": 10.0, "create_time": 1.0},
        102: {"name": "language_server", "cmdline": "ls", "cwd": "", "cpu_percent": 0.0, "ram_mb": 10.0, "create_time": 1.0},
        103: {"name": "cloudflared", "cmdline": "cloudflared", "cwd": "", "cpu_percent": 0.0, "ram_mb": 10.0, "create_time": 1.0},
        104: {"name": "filebrowser", "cmdline": "filebrowser -p 8084", "cwd": "/srv", "cpu_percent": 0.5, "ram_mb": 32.0, "create_time": 1.0},
    }
    monkeypatch.setattr(host.psutil, "net_connections", lambda kind="inet": conns)
    monkeypatch.setattr(host, "_get_process_info", lambda pid: proc_map[pid])
    monkeypatch.setattr(host, "_get_container_id_for_pid", lambda pid: "")

    res = host.discover_host_ports()
    assert [r["name"] for r in res] == ["filebrowser"]


def test_docker_discovery_deduplicates_dual_stack_same_port(monkeypatch):
    mock_client = MagicMock()
    c = MagicMock()
    c.id = "dc7332bb19454f56e9da4fb209ab9e7a07c0b65ebc602799ffa635cf9b9976c6"
    c.name = "qbittorrent"
    c.status = "running"
    c.image = MagicMock(tags=["linuxserver/qbittorrent:latest"])
    c.labels = {}
    c.attrs = {
        "Created": "2026-11-14T00:00:00Z",
        "Config": {"Image": "linuxserver/qbittorrent:latest"},
        "State": {"Status": "running", "Pid": 6065},
        "HostConfig": {"NetworkMode": "bridge"},
        "NetworkSettings": {
            "Ports": {
                "6881/tcp": [
                    {"HostIp": "0.0.0.0", "HostPort": "6881"},
                    {"HostIp": "::", "HostPort": "6881"},
                ]
            }
        },
    }
    mock_client.containers.list.return_value = [c]
    monkeypatch.setattr(docker_src, "get_docker_client", lambda force_retry=False: mock_client)
    monkeypatch.setattr(docker_src, "_docker_available", True)

    results = docker_src.discover_docker_containers()
    assert len(results) == 1
    assert results[0]["port"] == 6881
    assert results[0]["bind"] == "0.0.0.0"


def test_merge_suppresses_container_owned_host_processes_and_enriches_host_network(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "t.db"))
    docker_items = [
        {
            "id": "docker:qbittorrent:6881/tcp",
            "source": "docker",
            "name": "qbittorrent",
            "container_name": "qbittorrent",
            "container_id": "dc7332bb1945",
            "container_pid": 6065,
            "network_mode": "bridge",
            "port": 6881,
            "proto": "tcp",
            "bind": "0.0.0.0",
            "status": "up",
        },
        {
            "id": "docker:systor:0/tcp",
            "source": "docker",
            "name": "systor",
            "container_name": "systor",
            "container_id": "aaaa1111bbbb",
            "container_pid": 4276,
            "network_mode": "host",
            "port": 0,
            "proto": "tcp",
            "bind": "none",
            "status": "up",
        },
    ]
    host_items = [
        {
            "id": "host:qbittorrent-nox:6881/tcp",
            "source": "host",
            "name": "qbittorrent-nox",
            "process_name": "qbittorrent-nox",
            "port": 6881,
            "proto": "tcp",
            "bind": "0.0.0.0",
            "pid": 6065,
            "container_id": "dc7332bb1945",
            "status": "up",
        },
        {
            "id": "host:systor:6677/tcp",
            "source": "host",
            "name": "systor",
            "process_name": "systor",
            "port": 6677,
            "proto": "tcp",
            "bind": "0.0.0.0",
            "pid": 4276,
            "container_id": "aaaa1111bbbb",
            "status": "up",
        },
    ]
    monkeypatch.setattr(merge, "discover_docker_containers", lambda: docker_items)
    monkeypatch.setattr(merge, "discover_host_ports", lambda: host_items)

    apps, conflicts = merge.merge_discovered_apps(store)
    assert conflicts == []
    assert [a["id"] for a in apps] == ["docker:qbittorrent:6881/tcp", "docker:systor:6677/tcp"]
    systor = next(a for a in apps if a["name"] == "systor")
    assert systor["port"] == 6677
    assert systor["bind"] == "0.0.0.0"
    assert systor["open_url"] == "http://localhost:6677"


def test_docker_host_network_ignores_stale_port_bindings(monkeypatch):
    mock_client = MagicMock()
    c = MagicMock()
    c.id = "dc7332bb19454f56e9da4fb209ab9e7a07c0b65ebc602799ffa635cf9b9976c6"
    c.name = "linuxserver-qbittorrent-app-1"
    c.status = "running"
    c.image = MagicMock(tags=["linuxserver/qbittorrent:latest"])
    c.labels = {}
    c.attrs = {
        "Created": "2026-11-14T00:00:00Z",
        "Config": {"Image": "linuxserver/qbittorrent:latest"},
        "State": {"Status": "running", "Pid": 6065},
        "HostConfig": {
            "NetworkMode": "host",
            "PortBindings": {"8080/tcp": [{"HostIp": "", "HostPort": "8080"}]},
        },
        "NetworkSettings": {"Ports": {}},
    }
    mock_client.containers.list.return_value = [c]
    monkeypatch.setattr(docker_src, "get_docker_client", lambda force_retry=False: mock_client)
    monkeypatch.setattr(docker_src, "_docker_available", True)

    results = docker_src.discover_docker_containers()
    assert len(results) == 1
    assert results[0]["port"] == 0
    assert results[0]["network_mode"] == "host"
