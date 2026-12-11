"""Tests for cached HTTP/TLS WebProbe (Task 2.3)."""

import asyncio
import time
import pytest

from portly.backend.webprobe import WebProbe, probe_target_for_app


@pytest.mark.asyncio
async def test_http_server_detected():
    async def handle(reader, writer):
        await reader.read(256)
        writer.write(b"HTTP/1.0 200 OK\r\nContent-Length: 0\r\n\r\n")
        await writer.drain()
        writer.close()

    srv = await asyncio.start_server(handle, "127.0.0.1", 0)
    port = srv.sockets[0].getsockname()[1]
    try:
        wp = WebProbe(ttl_sec=60.0, timeout_sec=0.6)
        assert wp.cached("127.0.0.1", port) is None
        assert await wp.probe("127.0.0.1", port) is True
        assert wp.cached("127.0.0.1", port) is True
    finally:
        srv.close()
        await srv.wait_closed()


@pytest.mark.asyncio
async def test_non_http_server_false():
    async def handle(reader, writer):
        writer.write(b"SSH-2.0-OpenSSH_9.0\r\n")
        await writer.drain()
        writer.close()

    srv = await asyncio.start_server(handle, "127.0.0.1", 0)
    port = srv.sockets[0].getsockname()[1]
    try:
        wp = WebProbe(ttl_sec=60.0, timeout_sec=0.6)
        assert await wp.probe("127.0.0.1", port) is False
        assert wp.cached("127.0.0.1", port) is False
    finally:
        srv.close()
        await srv.wait_closed()


@pytest.mark.asyncio
async def test_closed_port_false():
    srv = await asyncio.start_server(lambda r, w: None, "127.0.0.1", 0)
    port = srv.sockets[0].getsockname()[1]
    srv.close()
    await srv.wait_closed()

    wp = WebProbe(ttl_sec=60.0, timeout_sec=0.4)
    assert await wp.probe("127.0.0.1", port) is False


@pytest.mark.asyncio
async def test_result_cached_for_ttl():
    conns = 0

    async def handle(reader, writer):
        nonlocal conns
        conns += 1
        await reader.read(256)
        writer.write(b"HTTP/1.1 302 Found\r\nLocation: /login\r\n\r\n")
        await writer.drain()
        writer.close()

    srv = await asyncio.start_server(handle, "127.0.0.1", 0)
    port = srv.sockets[0].getsockname()[1]
    try:
        wp = WebProbe(ttl_sec=60.0, timeout_sec=0.6)
        assert await wp.probe("127.0.0.1", port) is True
        assert await wp.probe("127.0.0.1", port) is True
        assert conns == 1
    finally:
        srv.close()
        await srv.wait_closed()


def test_cached_none_before_probe():
    wp = WebProbe()
    assert wp.cached("127.0.0.1", 59123) is None


@pytest.mark.asyncio
async def test_timeout_returns_false():
    async def silent_handle(reader, writer):
        await asyncio.sleep(2.0)
        writer.close()

    srv = await asyncio.start_server(silent_handle, "127.0.0.1", 0)
    port = srv.sockets[0].getsockname()[1]
    try:
        wp = WebProbe(ttl_sec=60.0, timeout_sec=0.2)
        t0 = time.monotonic()
        res = await wp.probe("127.0.0.1", port)
        elapsed = time.monotonic() - t0
        assert res is False
        assert elapsed < 0.8
    finally:
        srv.close()
        await srv.wait_closed()


def test_remote_custom_host_not_probed():
    remote = {"source": "custom", "host": "10.0.0.55", "bind": "10.0.0.55", "port": 8080, "proto": "tcp"}
    assert probe_target_for_app(remote) is None
    external = {"source": "custom", "host": "example.com", "bind": "example.com", "port": 443, "proto": "tcp"}
    assert probe_target_for_app(external) is None
    local_host = {"source": "host", "bind": "0.0.0.0", "port": 8096, "proto": "tcp"}
    assert probe_target_for_app(local_host) == ("127.0.0.1", 8096)
