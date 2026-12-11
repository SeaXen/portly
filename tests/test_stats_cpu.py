"""Tests for smoothed_cpu in stats.py (Task 1.3)."""

from portly.backend import stats


def test_smoothed_cpu_ignores_rapid_repeat_and_uses_ema():
    stats._reset_cpu_smoothing()
    first = stats.smoothed_cpu(0.0, 100.0)
    assert first == 0.0

    # Calling again within 0.9s returns previous value
    rapid = stats.smoothed_cpu(95.0, 100.5)
    assert rapid == 0.0

    # After 5s, EMA (alpha=0.4) smooths 0.0 -> 80.0 to 32.0 (between 0 and 80)
    next_val = stats.smoothed_cpu(80.0, 105.0)
    assert 0.0 < next_val < 80.0
    assert next_val == 32.0
