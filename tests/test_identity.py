"""Tests for friendly naming and group_id assignment (Task 2.1)."""

from portly.backend.identity import annotate_identity, friendly_name, group_id_for


def test_image_basename_becomes_title():
    app = {
        "id": "docker:ls-qbit:8080/tcp",
        "source": "docker",
        "name": "ls-qbit",
        "container_name": "ls-qbit",
        "image": "lscr.io/linuxserver/qbittorrent:latest",
    }
    assert friendly_name(app) == "Qbittorrent"


def test_compose_service_label_wins_over_image():
    app = {
        "id": "docker:mon-grafana-1:3000/tcp",
        "source": "docker",
        "name": "mon-grafana-1",
        "image": "grafana/grafana-oss:11.0",
        "labels": {"com.docker.compose.service": "grafana-ui"},
    }
    assert friendly_name(app) == "Grafana UI"


def test_trailing_replica_digit_stripped():
    app = {
        "id": "docker:redis-cache-1:6379/tcp",
        "source": "docker",
        "name": "redis-cache-1",
        "container_name": "redis-cache-1",
    }
    assert friendly_name(app) == "Redis Cache"


def test_python_module_name_used():
    app_mod = {
        "id": "host:python3:8000/tcp",
        "source": "host",
        "name": "python3",
        "process_name": "python3",
        "cmdline": "/usr/bin/python3 -m http.server 8000",
    }
    assert friendly_name(app_mod) == "http.server"

    app_script = {
        "id": "host:python3:8766/tcp",
        "source": "host",
        "name": "python3",
        "process_name": "python3",
        "cmdline": "/opt/venv/bin/python3 /opt/mnemosyne-dashboard/server.py --port 8766",
    }
    assert friendly_name(app_script) == "Mnemosyne Dashboard"


def test_user_override_wins():
    app = {
        "id": "docker:ls-qbit:8080/tcp",
        "source": "docker",
        "name": "My Torrent Box",
        "has_name_override": True,
        "image": "lscr.io/linuxserver/qbittorrent:latest",
        "labels": {"com.docker.compose.service": "qbittorrent"},
    }
    assert friendly_name(app) == "My Torrent Box"


def test_same_container_two_ports_share_group_id():
    a = {
        "id": "docker:qbittorrent:6881/tcp",
        "source": "docker",
        "container_id": "dc7332bb1945",
        "container_name": "linuxserver-qbittorrent-app-1",
        "compose_project": "linuxserver-qbittorrent",
        "compose_service": "app",
        "port": 6881,
    }
    b = {
        "id": "docker:qbittorrent:8080/tcp",
        "source": "docker",
        "container_id": "dc7332bb1945",
        "container_name": "linuxserver-qbittorrent-app-1",
        "compose_project": "linuxserver-qbittorrent",
        "compose_service": "app",
        "port": 8080,
    }
    assert group_id_for(a) == group_id_for(b)


def test_different_containers_do_not_share_group_id():
    a = {"id": "docker:a:80/tcp", "source": "docker", "container_id": "aaa111", "container_name": "web-a"}
    b = {"id": "docker:b:81/tcp", "source": "docker", "container_id": "bbb222", "container_name": "web-b"}
    assert group_id_for(a) != group_id_for(b)


def test_annotate_does_not_change_id_or_name():
    apps = [
        {"id": "docker:ls-qbit:8080/tcp", "source": "docker", "name": "ls-qbit", "image": "linuxserver/qbittorrent:latest"}
    ]
    annotate_identity(apps)
    assert apps[0]["id"] == "docker:ls-qbit:8080/tcp"
    assert apps[0]["name"] == "ls-qbit"
    assert apps[0]["display_name"] == "Qbittorrent"
    assert apps[0]["group_id"]
