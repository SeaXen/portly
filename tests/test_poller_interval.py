"""Tests for adaptive poller_sleep_seconds (Task 1.3)."""

from portly.backend.app import poller_sleep_seconds


def test_poller_sleep_seconds_active_and_idle():
    assert poller_sleep_seconds(3, True, False) == 3.0
    assert poller_sleep_seconds(3, True, True) == 3.0
    assert poller_sleep_seconds(3, False, False) == 30.0
    assert poller_sleep_seconds(3, False, True) == 12.0
    assert poller_sleep_seconds(0.2, True, False) == 1.0
    assert poller_sleep_seconds(60, False, False) == 60.0
