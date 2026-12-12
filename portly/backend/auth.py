"""Authentication, role management, session validation, and security rate limiting."""

import base64
import hashlib
import hmac
import logging
import os
import secrets
import struct
import threading
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

import bcrypt

from portly.backend.store import Store

logger = logging.getLogger("portly.auth")

# Active sessions cache: token -> session dict (authoritative state lives in the DB)
_sessions: Dict[str, Dict[str, Any]] = {}
_session_cache_ts: Dict[str, float] = {}
_cache_epoch: int = 0
SESSION_CACHE_TTL_SEC = 30.0
_store: Optional[Store] = None
_auth_lock = threading.Lock()

# Kept for callers/tests that reset the legacy in-process counter; the real,
# shared counter lives in the DB so all workers see the same failures.
class _FailedAttempts(dict):
    def clear(self):
        super().clear()
        try:
            _get_store().clear_all_login_attempts()
        except Exception:
            pass

_failed_attempts = _FailedAttempts()
_next_rate_cleanup: float = 0.0
_RATE_CLEANUP_INTERVAL = 60.0
LOGIN_LOCKOUT_SEC = 900.0  # 15 minutes, matching SECURITY.md

# Lockout policy: a strict per-username limit stops a distributed attacker, a
# looser per-IP limit stops one host hammering many accounts.
USER_MAX_ATTEMPTS = 5
IP_MAX_ATTEMPTS = 20

BCRYPT_ROUNDS = 10

_dummy_bcrypt_hash: Optional[str] = None
_dummy_bcrypt_lock = threading.Lock()


def _get_dummy_bcrypt_hash() -> str:
    """Lazily generate a valid dummy bcrypt hash on first failed login."""
    global _dummy_bcrypt_hash
    if _dummy_bcrypt_hash is None:
        with _dummy_bcrypt_lock:
            if _dummy_bcrypt_hash is None:
                _dummy_bcrypt_hash = bcrypt.hashpw(
                    b"portly-dummy-password",
                    bcrypt.gensalt(rounds=BCRYPT_ROUNDS),
                ).decode()
    return _dummy_bcrypt_hash


def __getattr__(name: str) -> Any:
    if name == "DUMMY_BCRYPT_HASH":
        return _get_dummy_bcrypt_hash()
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


def _get_store() -> Store:
    global _store
    if _store is None:
        _store = Store()
    return _store


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def get_setup_token() -> str:
    """Generates a single-use setup token, printing it once. Only its hash is stored.

    A new token is created each call (invalidating any previous one), so a token
    lost before setup can be regenerated with `portly reset-setup-token`.
    """
    env_token = os.environ.get("PORTLY_SETUP_TOKEN", "").strip()
    if env_token:
        return env_token
    with _auth_lock:
        token = secrets.token_hex(16)
        _get_store().save_setup_token(_token_hash(token))
        return token


def verify_setup_token(provided_token: str) -> bool:
    """Validates the setup token using constant-time hash comparison."""
    if not provided_token:
        return False
    provided = provided_token.strip()
    env_token = os.environ.get("PORTLY_SETUP_TOKEN", "").strip()
    if env_token:
        matched = hmac.compare_digest(provided, env_token)
        if matched:
            # Trade-off: an env token cannot be consumed without breaking operator
            # automation that reuses it — accepted as intentionally non-single-use.
            logger.warning("PORTLY_SETUP_TOKEN accepted: env setup tokens are reusable; rotate the secret after provisioning.")
        return matched
    record = _get_store().get_setup_token_record()
    if not record or not record.get("token_hash"):
        return False
    return hmac.compare_digest(_token_hash(provided), record["token_hash"])


def consume_setup_token():
    """Invalidates the setup token after the first admin is created."""
    if os.environ.get("PORTLY_SETUP_TOKEN", "").strip():
        return  # env override is intentionally non-consumable: rotating it would break operator automation
    with _auth_lock:
        _get_store().delete_setup_token()


def check_rate_limit(key: str, max_attempts: int = 5, window_sec: float = LOGIN_LOCKOUT_SEC) -> bool:
    """Returns True if the key is allowed to attempt login, False if rate limited."""
    global _next_rate_cleanup
    now = time.time()
    with _auth_lock:
        # Sweep the legacy dict so it cannot grow forever with unique keys.
        if now >= _next_rate_cleanup:
            for k in list(_failed_attempts):
                live = [t for t in _failed_attempts[k] if now - t < window_sec]
                if live:
                    _failed_attempts[k] = live
                else:
                    del _failed_attempts[k]
            _next_rate_cleanup = now + _RATE_CLEANUP_INTERVAL
    # The shared DB counter is authoritative across workers.
    since = now - window_sec
    try:
        db_attempts = _get_store().get_login_attempts(key, since)
    except Exception:
        db_attempts = []
    local = [t for t in _failed_attempts.get(key, []) if now - t < window_sec]
    return len(set(db_attempts) | set(local)) < max_attempts


def record_failed_attempt(key: str):
    """Records a failed authentication attempt in the shared store."""
    now = time.time()
    with _auth_lock:
        _failed_attempts.setdefault(key, []).append(now)
    try:
        _get_store().add_login_attempt(key, now)
    except Exception:
        pass


def clear_failed_attempts(key: str):
    """Clears failed attempts upon successful login."""
    with _auth_lock:
        _failed_attempts.pop(key, None)
    try:
        _get_store().clear_login_attempts(key)
    except Exception:
        pass


def validate_password(password: str) -> Tuple[bool, str]:
    """Validates password strength (minimum 10 characters, max 72 bytes for bcrypt)."""
    if not password or len(password) < 10:
        return False, "Password must be at least 10 characters long."
    if len(password.encode("utf-8")) > 72:
        # bcrypt silently truncates beyond 72 bytes, making distinct passwords equal.
        return False, "Password must be at most 72 bytes long."
    return True, ""


def hash_password(password: str) -> str:
    salt = bcrypt.gensalt(rounds=BCRYPT_ROUNDS)
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(password: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), hashed.encode("utf-8"))
    except Exception:
        return False


def verify_dummy_password(password: str):
    """Executes a bcrypt check against a dummy hash to normalize timing on missing users."""
    try:
        dummy_hash = globals().get("DUMMY_BCRYPT_HASH") or _get_dummy_bcrypt_hash()
        bcrypt.checkpw(password.encode("utf-8"), dummy_hash.encode("utf-8"))
    except Exception as e:
        # Never silent: a broken dummy hash would remove the timing guard.
        logger.debug(f"Dummy password verification failed: {e}")


def check_login_rate_limits(ip: str, username: str) -> bool:
    """Two-key lockout: strict per-username, looser per-IP. True when allowed."""
    return (
        check_rate_limit(f"user:{username.strip().lower()}", max_attempts=USER_MAX_ATTEMPTS)
        and check_rate_limit(f"ip:{ip}", max_attempts=IP_MAX_ATTEMPTS)
    )


def record_failed_login(ip: str, username: str):
    record_failed_attempt(f"user:{username.strip().lower()}")
    record_failed_attempt(f"ip:{ip}")


def clear_failed_login(username: str):
    """A successful login clears the username counter; the IP counter decays on its own."""
    clear_failed_attempts(f"user:{username.strip().lower()}")


def create_session(user_id: str, username: str, role: str) -> str:
    token = secrets.token_urlsafe(32)
    expires_at = time.time() + (86400 * 7)  # 7 days
    sess = {
        "user_id": user_id,
        "username": username,
        "role": role,
        "created_at": time.time(),
        "expires_at": expires_at,
    }
    with _auth_lock:
        _sessions[token] = sess
        _session_cache_ts.pop(token, None)
    try:
        _get_store().save_session(token, user_id, username, role, expires_at)
    except Exception as e:
        logger.warning(f"Could not persist session to database: {e}")
    return token


def validate_session(token: Optional[str]) -> Optional[Dict[str, Any]]:
    if not token:
        return None
    now_mono = time.monotonic()
    now_wall = time.time()
    expired_hit = False
    with _auth_lock:
        local = _sessions.get(token)
        cached_at = _session_cache_ts.get(token)
        if local is not None and cached_at is not None and (now_mono - cached_at) < SESSION_CACHE_TTL_SEC:
            if local.get("expires_at", 0) < now_wall:
                _sessions.pop(token, None)
                _session_cache_ts.pop(token, None)
                expired_hit = True
            else:
                return dict(local)
        epoch_before = _cache_epoch

    if expired_hit:
        try:
            _get_store().delete_session(token)
        except Exception:
            pass
        return None

    try:
        db_sess = _get_store().get_session(token)
    except Exception:
        db_sess = None
    with _auth_lock:
        local = _sessions.get(token)
    if not db_sess:
        with _auth_lock:
            _sessions.pop(token, None)
            _session_cache_ts.pop(token, None)
        return None
    sess = dict(db_sess)
    now_wall = time.time()
    if (local and now_wall > local["expires_at"]) or now_wall > sess["expires_at"]:
        with _auth_lock:
            _sessions.pop(token, None)
            _session_cache_ts.pop(token, None)
        try:
            _get_store().delete_session(token)
        except Exception:
            pass
        return None
    # Reflect the current role in case the users table changed.
    try:
        user = _get_store().get_user_by_id(sess.get("user_id", ""))
        if user:
            sess["role"] = user["role"]
            sess["username"] = user["username"]
            sess["totp_enabled"] = bool(user.get("totp_enabled"))
    except Exception:
        pass
    now_mono = time.monotonic()
    with _auth_lock:
        if _cache_epoch == epoch_before:
            _sessions[token] = sess
            _session_cache_ts[token] = now_mono
    return dict(sess)


def revoke_session(token: str):
    global _cache_epoch
    with _auth_lock:
        _sessions.pop(token, None)
        _session_cache_ts.pop(token, None)
        _cache_epoch += 1
    try:
        _get_store().delete_session(token)
    except Exception:
        pass


def revoke_all_sessions(user_id: str):
    """Revokes all active sessions for a user across memory and database."""
    global _cache_epoch
    with _auth_lock:
        tokens_to_drop = [t for t, s in _sessions.items() if s.get("user_id") == user_id]
        for t in tokens_to_drop:
            _sessions.pop(t, None)
            _session_cache_ts.pop(t, None)
        _cache_epoch += 1
    try:
        _get_store().delete_user_sessions(user_id)
    except Exception:
        pass


def revoke_user_sessions(user_id: str):
    """Alias for revoke_all_sessions."""
    revoke_all_sessions(user_id)


def invalidate_session_cache():
    """Clear the in-memory session cache so updated user attributes take effect immediately."""
    global _cache_epoch
    with _auth_lock:
        _sessions.clear()
        _session_cache_ts.clear()
        _cache_epoch += 1


def prune_expired_sessions():
    global _cache_epoch
    now = time.time()
    with _auth_lock:
        expired = [t for t, s in _sessions.items() if s.get("expires_at", 0) < now]
        for t in expired:
            _sessions.pop(t, None)
            _session_cache_ts.pop(t, None)
        _cache_epoch += 1
    try:
        _get_store().prune_expired_sessions()
    except Exception:
        pass


def generate_totp_secret() -> str:
    """Generate a 160-bit Base32 secret (no padding) for RFC 6238 TOTP."""
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")


def totp_provisioning_uri(username: str, secret: str, issuer: str = "Portly") -> str:
    """Return an otpauth:// URI compatible with standard authenticator apps."""
    label = quote(f"{issuer}:{username}", safe=":")
    return f"otpauth://totp/{label}?secret={secret}&issuer={quote(issuer)}&algorithm=SHA1&digits=6&period=30"


def _totp_at(secret: str, counter: int) -> str:
    padded = secret.strip().upper().replace(" ", "")
    padded += "=" * (-len(padded) % 8)
    key = base64.b32decode(padded, casefold=True)
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return f"{code_int % 1_000_000:06d}"


def verify_totp_code(secret: str, code: str, window: int = 1, now: Optional[float] = None) -> bool:
    """Verify a 6-digit TOTP code within +/- window 30s steps using constant-time compare."""
    if not secret or not code:
        return False
    cleaned = code.strip().replace(" ", "")
    if len(cleaned) != 6 or not cleaned.isdigit():
        return False
    ts = time.time() if now is None else now
    counter = int(ts // 30)
    matched = False
    try:
        for offset in range(-window, window + 1):
            expected = _totp_at(secret, counter + offset)
            if hmac.compare_digest(cleaned, expected):
                matched = True
    except Exception:
        return False
    return matched


class AuthManager:
    """Facade over module-level session management with 30s TTL read caching."""

    @staticmethod
    def create_session(user_id: str, username: str, role: str) -> str:
        return create_session(user_id, username, role)

    @staticmethod
    def validate_session(token: Optional[str]) -> Optional[Dict[str, Any]]:
        return validate_session(token)

    @staticmethod
    def revoke_session(token: str) -> None:
        revoke_session(token)

    @staticmethod
    def revoke_user_sessions(user_id: str) -> None:
        revoke_all_sessions(user_id)

    @staticmethod
    def revoke_all_sessions(user_id: str) -> None:
        revoke_all_sessions(user_id)

    @staticmethod
    def prune_expired_sessions() -> None:
        prune_expired_sessions()

