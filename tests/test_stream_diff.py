"""Tests for SSE structural fingerprint volatility (Task 1.2)."""

from portly.backend.app import _sse_structural_fingerprint


def test_health_latency_change_is_not_structural():
    a = [{"id": "docker:web:80/tcp", "status": "up", "health": "healthy", "health_latency_ms": 12}]
    b = [{"id": "docker:web:80/tcp", "status": "up", "health": "healthy", "health_latency_ms": 48}]
    assert _sse_structural_fingerprint(a, [], True, "") == _sse_structural_fingerprint(b, [], True, "")


def test_status_change_is_structural():
    a = [{"id": "docker:web:80/tcp", "status": "up", "health": "healthy", "health_latency_ms": 12}]
    b = [{"id": "docker:web:80/tcp", "status": "down", "health": "healthy", "health_latency_ms": 12}]
    assert _sse_structural_fingerprint(a, [], True, "") != _sse_structural_fingerprint(b, [], True, "")
