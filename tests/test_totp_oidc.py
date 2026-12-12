"""Tests for TOTP 2FA and optional OIDC SSO login."""

import time
from urllib.parse import parse_qs, urlparse

from fastapi.testclient import TestClient

from portly.backend import auth
from portly.backend.app import app, store


def _totp_now(secret: str) -> str:
    return auth._totp_at(secret, int(time.time() // 30))


def test_totp_lifecycle_and_login(monkeypatch):
    username = "totp_admin_test"
    password = "StrongPassword123!"
    existing = store.get_user(username)
    if existing:
        store.delete_user(existing["id"])

    uid = "u_totp_test_1"
    store.create_user(uid, username, auth.hash_password(password), role="admin")
    client = TestClient(app, headers={"Origin": "http://testserver"})

    try:
        # 1. Login without 2FA works normally
        r = client.post("/api/auth/login", json={"username": username, "password": password})
        assert r.status_code == 200

        # 2. Setup TOTP
        setup_res = client.post("/api/auth/totp/setup")
        assert setup_res.status_code == 200
        secret = setup_res.json()["secret"]
        assert setup_res.json()["otpauth_uri"].startswith("otpauth://totp/")

        # 3. Enable TOTP fails with wrong code
        bad_enable = client.post("/api/auth/totp/enable", json={"code": "000000", "password": password})
        assert bad_enable.status_code == 400

        # 4. Enable TOTP succeeds with valid code
        good_enable = client.post("/api/auth/totp/enable", json={"code": _totp_now(secret), "password": password})
        assert good_enable.status_code == 200
        assert good_enable.json()["totp_enabled"] is True

        # 5. Logout & login without code -> TOTP_REQUIRED
        client.post("/api/auth/logout")
        req_totp = client.post("/api/auth/login", json={"username": username, "password": password})
        assert req_totp.status_code == 401
        assert req_totp.json()["detail"]["code"] == "TOTP_REQUIRED"

        # 6. Login with wrong TOTP -> INVALID_TOTP
        bad_totp = client.post(
            "/api/auth/login",
            json={"username": username, "password": password, "totp_code": "000000"},
        )
        assert bad_totp.status_code == 401
        assert bad_totp.json()["detail"]["code"] == "INVALID_TOTP"

        # 7. Login with valid TOTP -> 200
        ok_totp = client.post(
            "/api/auth/login",
            json={"username": username, "password": password, "totp_code": _totp_now(secret)},
        )
        assert ok_totp.status_code == 200

        # 8. Disable TOTP
        dis = client.post("/api/auth/totp/disable", json={"password": password, "code": _totp_now(secret)})
        assert dis.status_code == 200
        assert dis.json()["totp_enabled"] is False
    finally:
        store.delete_user(uid)


def test_oidc_status_login_and_callback(monkeypatch):
    client = TestClient(app, headers={"Origin": "http://testserver"})
    monkeypatch.delenv("PORTLY_OIDC_ISSUER", raising=False)
    assert client.get("/api/auth/oidc/status").json()["enabled"] is False

    monkeypatch.setenv("PORTLY_OIDC_ISSUER", "https://sso.example.com")
    monkeypatch.setenv("PORTLY_OIDC_CLIENT_ID", "portly-client")
    monkeypatch.setenv("PORTLY_OIDC_CLIENT_SECRET", "portly-secret")
    monkeypatch.setenv("PORTLY_OIDC_PROVIDER_NAME", "Authentik")
    monkeypatch.setenv("PORTLY_OIDC_AUTO_PROVISION", "viewer")

    st = client.get("/api/auth/oidc/status").json()
    assert st == {"enabled": True, "provider_name": "Authentik"}

    from portly.backend import app as app_module

    monkeypatch.setattr(
        app_module,
        "_get_oidc_discovery",
        lambda issuer: {
            "authorization_endpoint": "https://sso.example.com/authorize",
            "token_endpoint": "https://sso.example.com/token",
            "userinfo_endpoint": "https://sso.example.com/userinfo",
        },
    )

    login_res = client.get("/api/auth/oidc/login", follow_redirects=False)
    assert login_res.status_code == 302
    loc = urlparse(login_res.headers["location"])
    qs = parse_qs(loc.query)
    assert "state" in qs
    assert qs["code_challenge_method"] == ["S256"]

    state_val = qs["state"][0]

    # Mock token + userinfo HTTP calls inside urllib.request.urlopen
    import io
    import json
    import urllib.request

    class _FakeResp:
        def __init__(self, payload):
            self._buf = io.BytesIO(json.dumps(payload).encode("utf-8"))

        def read(self):
            return self._buf.read()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def _fake_urlopen(req, timeout=10):
        url = req.full_url if hasattr(req, "full_url") else str(req)
        if url.endswith("/token"):
            return _FakeResp({"access_token": "tok_123"})
        return _FakeResp({"preferred_username": "oidc_alice"})

    monkeypatch.setattr(urllib.request, "urlopen", _fake_urlopen)

    try:
        cb = client.get(f"/api/auth/oidc/callback?code=abc&state={state_val}", follow_redirects=False)
        assert cb.status_code == 302
        assert cb.headers["location"] == "/"
        assert "portly_session" in cb.cookies
        me = client.get("/api/auth/me").json()
        assert me["authenticated"] is True
        assert me["user"]["username"] == "oidc_alice"
        assert me["user"]["role"] == "viewer"
    finally:
        u = store.get_user("oidc_alice")
        if u:
            store.delete_user(u["id"])
