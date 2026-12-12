"""Tests for SSE structural and telemetry fingerprinting and split stream events."""

import asyncio
import json
from unittest.mock import AsyncMock, MagicMock

import pytest

from portly.backend import app as app_module
from portly.backend.app import _sse_snapshot_fingerprint, _sse_structural_fingerprint


def test_sse_fingerprint_ignores_fresh_stats_age_ticks():
    app_t1 = [{"id": "docker:web", "name": "web", "port": 8080, "cpu_percent": 1.2, "stats_age_sec": 2.1}]
    app_t2 = [{"id": "docker:web", "name": "web", "port": 8080, "cpu_percent": 1.2, "stats_age_sec": 5.4}]

    k1 = _sse_snapshot_fingerprint(app_t1, [], True, "")
    k2 = _sse_snapshot_fingerprint(app_t2, [], True, "")
    assert k1 == k2


def test_sse_fingerprint_detects_staleness_and_field_changes():
    fresh = [{"id": "docker:web", "name": "web", "port": 8080, "cpu_percent": 1.2, "stats_age_sec": 12.0, "uptime_sec": 100}]
    stale = [{"id": "docker:web", "name": "web", "port": 8080, "cpu_percent": 1.2, "stats_age_sec": 18.0, "uptime_sec": 100}]
    cpu_changed = [{"id": "docker:web", "name": "web", "port": 8080, "cpu_percent": 4.5, "stats_age_sec": 12.0, "uptime_sec": 100}]
    uptime_changed = [{"id": "docker:web", "name": "web", "port": 8080, "cpu_percent": 1.2, "stats_age_sec": 12.0, "uptime_sec": 105}]

    k_fresh = _sse_snapshot_fingerprint(fresh, [], True, "")
    k_stale = _sse_snapshot_fingerprint(stale, [], True, "")
    k_cpu = _sse_snapshot_fingerprint(cpu_changed, [], True, "")
    k_uptime = _sse_snapshot_fingerprint(uptime_changed, [], True, "")

    assert k_fresh != k_stale
    assert k_fresh != k_cpu
    assert k_fresh == k_uptime


def test_sse_structural_fingerprint_ignores_volatile_tick_fields():
    base_app = {
        "id": "docker:web:80/tcp",
        "name": "web",
        "port": 8080,
        "status": "up",
        "category_id": "web",
        "cpu_percent": 1.2,
        "ram_mb": 128.0,
        "uptime_sec": 100,
        "stats_age_sec": 1.0,
        "net_rx_mb": 10.0,
        "net_tx_mb": 5.0,
        "block_read_mb": 1.0,
        "block_write_mb": 2.0,
    }
    tick_app = {
        **base_app,
        "cpu_percent": 45.8,
        "ram_mb": 256.5,
        "uptime_sec": 103,
        "stats_age_sec": 20.0,
        "net_rx_mb": 99.4,
        "net_tx_mb": 54.1,
        "block_read_mb": 12.3,
        "block_write_mb": 8.7,
    }

    assert _sse_structural_fingerprint([base_app], [], True, "") == _sse_structural_fingerprint(
        [tick_app], [], True, ""
    )


def test_sse_structural_fingerprint_detects_structural_changes():
    base_app = {
        "id": "docker:web:80/tcp",
        "name": "web",
        "port": 8080,
        "status": "up",
        "category_id": "web",
        "cpu_percent": 1.2,
        "ram_mb": 128.0,
    }
    status_changed = [{**base_app, "status": "down"}]
    port_changed = [{**base_app, "port": 8081}]
    cat_changed = [{**base_app, "category_id": "databases"}]
    conflicts = [{"port": 8080, "proto": "tcp", "apps": ["web", "other"], "ids": ["a", "b"]}]

    k_base = _sse_structural_fingerprint([base_app], [], True, "")
    assert k_base != _sse_structural_fingerprint(status_changed, [], True, "")
    assert k_base != _sse_structural_fingerprint(port_changed, [], True, "")
    assert k_base != _sse_structural_fingerprint(cat_changed, [], True, "")
    assert k_base != _sse_structural_fingerprint([base_app], conflicts, True, "")
    assert k_base != _sse_structural_fingerprint([base_app], [], False, "down")


def test_sse_split_stream_stats_vs_snapshot(monkeypatch):
    q = asyncio.Queue(maxsize=16)
    app_tick_1 = {
        "id": "docker:web:80/tcp",
        "source": "docker",
        "name": "web",
        "port": 8080,
        "status": "up",
        "category_id": "web",
        "cpu_percent": 2.0,
        "ram_mb": 100.0,
        "uptime_sec": 50,
        "stats_age_sec": 1.0,
        "net_rx_mb": 1.0,
    }
    app_tick_2 = {
        **app_tick_1,
        "cpu_percent": 19.5,
        "ram_mb": 140.0,
        "uptime_sec": 53,
        "stats_age_sec": 2.0,
        "net_rx_mb": 4.2,
    }
    app_tick_3 = {
        **app_tick_2,
        "status": "down",
    }

    scan_sequence = iter([
        ([app_tick_1], []),
        ([app_tick_2], []),
        ([app_tick_3], []),
    ])
    event_sequence = iter([
        [],
        [],
        [{"id": 9, "ts": 1700001234.5, "type": "container_state", "message": "down"}],
    ])

    monkeypatch.setattr(app_module, "_sse_subscribers", [q])
    monkeypatch.setattr(app_module, "_last_sse_structural_key", None)
    monkeypatch.setattr(app_module, "_last_sse_snapshot_key", None)
    monkeypatch.setattr(app_module, "_refresh_seq", 0)
    monkeypatch.setattr(app_module, "_refresh_done_seq", 0)
    monkeypatch.setattr(app_module, "merge_discovered_apps", lambda store, public_host="": next(scan_sequence))
    monkeypatch.setattr(app_module, "detect_changes", lambda apps, conflicts, store: next(event_sequence))
    monkeypatch.setattr(app_module, "is_docker_available", lambda: (True, ""))
    monkeypatch.setattr(app_module, "collect_snapshot", lambda **kw: {})
    monkeypatch.setattr(app_module, "get_current_stats", lambda **kw: {"cpu": {"percent": 5.0}})

    async def _run():
        # 1. First scan -> structural snapshot
        await app_module._real_refresh_discovery()
        msg1 = json.loads(q.get_nowait())
        assert msg1["type"] == "snapshot"
        assert "apps" in msg1
        assert "conflicts" in msg1
        assert "app_metrics" in msg1

        # 2. Second scan (only volatile telemetry changed) -> lightweight stats tick
        await app_module._real_refresh_discovery()
        msg2 = json.loads(q.get_nowait())
        assert msg2["type"] == "stats"
        assert "apps" not in msg2
        assert "conflicts" not in msg2
        assert "stats" in msg2
        assert "last_scan" in msg2
        assert "safe_mode" in msg2
        assert "unlock_remaining_sec" in msg2
        assert "docker:web:80/tcp" in msg2["app_metrics"]
        metric = msg2["app_metrics"]["docker:web:80/tcp"]
        assert metric[0] == 19.5
        assert metric[1] == 140.0
        assert metric[2] == 53

        # 3. Third scan (status changed + event logged) -> structural snapshot + events_latest_ts
        await app_module._real_refresh_discovery()
        msg3 = json.loads(q.get_nowait())
        assert msg3["type"] == "snapshot"
        assert "apps" in msg3
        assert msg3["apps"][0]["status"] == "down"
        assert msg3["events_latest_ts"] == pytest.approx(1700001234.5)

        # 4. Stream generator emits named `snapshot` and `stats` events
        req = MagicMock()
        req.is_disconnected = AsyncMock(side_effect=[False, False, False, True])
        res = await app_module.sse_stream(req, user={"role": "admin"})
        gen = res.body_iterator
        first = await gen.__anext__()
        assert first["event"] == "snapshot"
        first_data = json.loads(first["data"])
        assert first_data["type"] == "snapshot"
        assert "apps" in first_data
        assert "app_metrics" in first_data

        # Push a stats tick to the newly registered subscriber queue
        app_module._broadcast_sse_message({
            "type": "stats",
            "stats": {"cpu": {"percent": 8.0}},
            "last_scan": 1234.0,
            "safe_mode": True,
            "unlock_remaining_sec": None,
            "app_metrics": {},
        })
        second = await gen.__anext__()
        assert second["event"] == "stats"
        second_data = json.loads(second["data"])
        assert second_data["type"] == "stats"
        assert "apps" not in second_data

    asyncio.run(_run())


def test_idle_identical_stats_tick_skipped_and_history_omitted(monkeypatch):
    """Identical stats + app_metrics ticks do not emit redundant SSE events."""
    import time
    from portly.backend import stats as stats_module

    q = asyncio.Queue(maxsize=16)
    app_idle = {
        "id": "host:p:8080/tcp",
        "name": "srv",
        "port": 8080,
        "proto": "tcp",
        "source": "host",
        "status": "up",
        "cpu_percent": 1.0,
        "ram_mb": 20.0,
        "uptime_sec": None,
        "stats_age_sec": None,
    }
    monkeypatch.setattr(app_module, "_sse_subscribers", [q])
    monkeypatch.setattr(app_module, "_last_sse_structural_key", None)
    monkeypatch.setattr(app_module, "_last_sse_stats_key", None)
    monkeypatch.setattr(app_module, "_last_sse_app_metrics_key", None)
    monkeypatch.setattr(app_module, "_refresh_seq", 0)
    monkeypatch.setattr(app_module, "_refresh_done_seq", 0)
    monkeypatch.setattr(app_module, "merge_discovered_apps", lambda store, public_host="": ([app_idle], []))
    monkeypatch.setattr(app_module, "detect_changes", lambda apps, conflicts, store: [])
    monkeypatch.setattr(app_module, "is_docker_available", lambda: (True, ""))
    monkeypatch.setattr(app_module, "collect_snapshot", lambda **kw: {})
    monkeypatch.setattr(
        app_module,
        "get_current_stats",
        lambda **kw: {"cpu": {"percent": 2.0, **({} if not kw.get("include_history", True) else {"history": [2.0]})}, "ts": time.time()},
    )

    async def _run():
        await app_module._real_refresh_discovery()
        assert q.qsize() == 1
        snap = json.loads(q.get_nowait())
        assert snap["type"] == "snapshot"
        assert "history" in snap["stats"]["cpu"]

        # Second identical idle scan -> skipped completely
        await app_module._real_refresh_discovery()
        assert q.qsize() == 0

    asyncio.run(_run())
    compact = stats_module.get_current_stats(include_history=False)
    assert "history" not in compact["cpu"]

