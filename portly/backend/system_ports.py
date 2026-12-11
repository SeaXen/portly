"""System/OS daemon port classification (Task 2.2)."""

from __future__ import annotations

from typing import Any, Dict, FrozenSet

DEFAULT_SYSTEM_PORTS: FrozenSet[int] = frozenset(
    {22, 53, 67, 68, 111, 123, 137, 138, 139, 445, 631, 5353}
)


def parse_extra_system_ports(raw: str) -> FrozenSet[int]:
    ports = set()
    for part in (raw or "").split(","):
        tok = part.strip()
        if not tok:
            continue
        try:
            num = int(tok)
        except ValueError:
            continue
        if 1 <= num <= 65535:
            ports.add(num)
    return frozenset(ports)


def is_system_port(app: Dict[str, Any], extra: FrozenSet[int] = frozenset()) -> bool:
    """Return True if app is an unpinned non-web host daemon on a known system port."""
    if (app.get("source") or "").lower() != "host":
        return False
    if app.get("pinned"):
        return False
    if app.get("is_web") is True:
        return False
    try:
        port = int(app.get("port") or 0)
    except (TypeError, ValueError):
        return False
    return port in DEFAULT_SYSTEM_PORTS or port in extra
