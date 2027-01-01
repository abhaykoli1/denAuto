"""Security primitives ported from the TypeScript app (same formats):

* Passwords: scrypt N=2^15 r=8 p=3, stored ``scrypt:N:r:p:<salt b64url>:<hash b64url>``
  (existing hashes from scripts/hash-password.mjs keep working).
* Sessions: 256-bit random token cookie; only its SHA-256 hash is stored.
* CSRF: HMAC(SESSION_SECRET, "csrf.v1\n<seed cookie>\n<binding>") — the Next.js
  proxy issues the seed cookie and pages embed the token; FastAPI verifies it.
* Rate limiting: login_attempts collection buckets.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

from . import config
from .db import col

PARAMS = {"N": 1 << 15, "r": 8, "p": 3}
KEY_LENGTH = 32
SALT_LENGTH = 16

_ephemeral_secret: str | None = None


def _signing_secret() -> str:
    global _ephemeral_secret
    configured = config.SESSION_SECRET
    if configured and len(configured) >= 32:
        return configured
    if _ephemeral_secret is None:
        _ephemeral_secret = secrets.token_hex(32)
        print("[security] SESSION_SECRET missing/short — using a temporary secret (forms break on restart). Set SESSION_SECRET in .env")
    return _ephemeral_secret


# --- passwords ---------------------------------------------------------------

def _derive(password: str, salt: bytes, N: int, r: int, p: int, dklen: int) -> bytes:
    return hashlib.scrypt(password.encode("utf-8").normalize("NFKC") if hasattr(str, "normalize") else password.encode("utf-8"), salt=salt, n=N, r=r, p=p, dklen=dklen, maxmem=256 * N * r)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(SALT_LENGTH)
    import unicodedata

    key = hashlib.scrypt(unicodedata.normalize("NFKC", password).encode("utf-8"), salt=salt, n=PARAMS["N"], r=PARAMS["r"], p=PARAMS["p"], dklen=KEY_LENGTH, maxmem=256 * PARAMS["N"] * PARAMS["r"])
    return ":".join(["scrypt", str(PARAMS["N"]), str(PARAMS["r"]), str(PARAMS["p"]), base64.urlsafe_b64encode(salt).decode().rstrip("="), base64.urlsafe_b64encode(key).decode().rstrip("=")])


def verify_password(password: str, stored: str) -> bool:
    parts = stored.split(":")
    if len(parts) != 6 or parts[0] != "scrypt":
        return False
    try:
        N, r, p = int(parts[1]), int(parts[2]), int(parts[3])
    except ValueError:
        return False
    valid = (
        1 << 14 <= N <= 1 << 20 and (N & (N - 1)) == 0 and 1 <= r <= 32 and 1 <= p <= 16
    )
    if not valid:
        return False
    try:
        def dec(s: str) -> bytes:
            return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))

        salt, expected = dec(parts[4]), dec(parts[5])
        if len(salt) < 8 or len(expected) < 16:
            return False
        import unicodedata

        actual = hashlib.scrypt(unicodedata.normalize("NFKC", password).encode("utf-8"), salt=salt, n=N, r=r, p=p, dklen=len(expected), maxmem=256 * N * r)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


_dummy_hash: str | None = None


async def burn_password_check(password: str) -> None:
    global _dummy_hash
    if _dummy_hash is None:
        _dummy_hash = hash_password(secrets.token_hex(16))
    verify_password(password, _dummy_hash)


def safe_equal(a: str, b: str) -> bool:
    return hmac.compare_digest(hashlib.sha256(a.encode()).digest(), hashlib.sha256(b.encode()).digest())


def verify_owner_credentials(username: str, password: str) -> str:
    """Returns 'ok' | 'invalid' | 'not_configured' (mirrors the TS check)."""
    expected = config.OWNER_USERNAME
    pw_hash = config.OWNER_PASSWORD_HASH
    plain = config.OWNER_PASSWORD
    if not expected or (not pw_hash and not plain):
        return "not_configured"
    username_ok = safe_equal(username.strip().lower(), expected.lower())
    password_ok = verify_password(password, pw_hash) if pw_hash else safe_equal(password, plain or "")
    return "ok" if (username_ok and password_ok) else "invalid"


def owner_login_configured() -> bool:
    return bool(config.OWNER_USERNAME and (config.OWNER_PASSWORD_HASH or config.OWNER_PASSWORD))


# --- CSRF --------------------------------------------------------------------

ANONYMOUS = "anon"
CSRF_FIELD = "csrf_token"
CSRF_HEADER = "x-csrf-token"


def sign_csrf(seed: str, binding: str) -> str:
    digest = hmac.new(_signing_secret().encode(), f"csrf.v1\n{seed}\n{binding}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).decode().rstrip("=")


def _first(value: str | None) -> str:
    return (value or "").split(",")[0].strip().lower()


def is_same_origin_request(headers) -> bool:
    fetch_site = headers.get("sec-fetch-site")
    if fetch_site:
        return fetch_site == "same-origin"
    origin = headers.get("origin")
    if not origin:
        return True
    if origin == "null":
        return False
    try:
        origin_host = urlparse(origin).netloc.lower()
    except Exception:
        return False
    our_hosts = []
    for h in (headers.get("x-forwarded-host"), headers.get("host")):
        if h:
            our_hosts += [part.strip().lower() for part in h.split(",") if part.strip()]
    return origin_host in our_hosts


def parse_cookies(cookie_header: str | None) -> dict[str, str]:
    out: dict[str, str] = {}
    for part in (cookie_header or "").split(";"):
        part = part.strip()
        if "=" in part:
            k, v = part.split("=", 1)
            out[k.strip()] = v.strip()
    return out


def verify_csrf(headers, submitted: str | None, binding: str = ANONYMOUS) -> bool:
    if not submitted or len(submitted) > 200:
        return False
    if not is_same_origin_request(headers):
        return False
    cookies = parse_cookies(headers.get("cookie"))
    seed = cookies.get("__Host-sc_csrf") or cookies.get("sc_csrf")
    if not seed:
        return False
    return hmac.compare_digest(sign_csrf(seed, binding), submitted)


# --- cookies -----------------------------------------------------------------

LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "[::1]"}


def _host_name(headers) -> str:
    host = _first(headers.get("x-forwarded-host")) or _first(headers.get("host"))
    return host.rsplit(":", 1)[0] if host.count(":") == 1 and not host.startswith("[") else host


def is_secure_request(headers) -> bool:
    forced = config.COOKIE_SECURE
    if forced == "true":
        return True
    if forced == "false":
        return False
    if _first(headers.get("x-forwarded-proto")) == "https":
        return True
    if _host_name(headers) in LOOPBACK_HOSTS:
        return False
    if headers.get("sec-fetch-site"):
        return True
    return _first(headers.get("origin")).startswith("https://")


def cookie_context(headers) -> dict:
    secure = is_secure_request(headers)
    frame_dests = {"iframe", "frame", "embed", "object", "fencedframe"}
    embedded = secure and config.ALLOW_EMBEDDING and _first(headers.get("sec-fetch-dest")) in frame_dests
    return {"secure": secure, "embedded": embedded}


def cookie_name(kind: str, context: dict) -> str:
    return f"{'__Host-' if context['secure'] else ''}sc_{kind}"


def build_cookie(name: str, value: str, context: dict, max_age: int) -> str:
    parts = [f"{name}={value}", "Path=/", "HttpOnly", f"Max-Age={max_age}"]
    if context["secure"]:
        parts.append("Secure")
    if context["embedded"]:
        parts += ["SameSite=None", "Partitioned"]
    else:
        parts.append("SameSite=Lax")
    return "; ".join(parts)


def expire_cookie(name: str, context: dict) -> list[str]:
    base = [f"{name}=", "Path=/", "HttpOnly", "Max-Age=0", "Expires=Thu, 01 Jan 1970 00:00:00 GMT"]
    variants = [base + (["Secure"] if context["secure"] else []) + ["SameSite=Lax"]]
    if context["secure"] and config.ALLOW_EMBEDDING:
        variants.append(base + ["Secure", "SameSite=None", "Partitioned"])
    return ["; ".join(v) for v in variants]


# --- sessions (Mongo) --------------------------------------------------------

def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def create_auth_session(role: str, member_id, ttl_seconds: int, next_id) -> str:
    token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    await col("auth_sessions").insert_one(
        {
            "id": await next_id("auth_sessions"),
            "token_hash": hash_session_token(token),
            "role": role,
            "member_id": member_id,
            "created_at": now,
            "expires_at": now + timedelta(seconds=ttl_seconds),
        }
    )
    return token


async def find_auth_session(role: str, token: str | None):
    if not token or len(token) < 20 or len(token) > 200:
        return None
    row = await col("auth_sessions").find_one(
        {"token_hash": hash_session_token(token), "role": role, "expires_at": {"$gt": datetime.now(timezone.utc)}}
    )
    return row


async def revoke_auth_session(session_id: int) -> None:
    await col("auth_sessions").delete_one({"id": session_id})


async def revoke_member_sessions(member_id: int) -> None:
    await col("auth_sessions").delete_many({"role": "member", "member_id": member_id})


async def revoke_other_member_sessions(member_id: int, keep_session_id: int) -> None:
    await col("auth_sessions").delete_many({"role": "member", "member_id": member_id, "id": {"$ne": keep_session_id}})


def request_session_token(headers, role: str):
    cookies = parse_cookies(headers.get("cookie"))
    return cookies.get(f"__Host-sc_{role}") or cookies.get(f"sc_{role}")


# --- rate limiting -----------------------------------------------------------

async def _count_recent(bucket: str, window_seconds: int):
    since = datetime.now(timezone.utc) - timedelta(seconds=window_seconds)
    attempts = 0
    retry_after = 1
    earliest = None
    async for doc in col("login_attempts").find({"bucket": bucket, "created_at": {"$gt": since}}):
        attempts += 1
        created = doc["created_at"]
        if getattr(created, "tzinfo", None) is None:
            created = created.replace(tzinfo=timezone.utc)
        if earliest is None or created < earliest:
            earliest = created
    if earliest is not None:
        retry_after = max(1, int((earliest + timedelta(seconds=window_seconds) - datetime.now(timezone.utc)).total_seconds()) + 1)
    return attempts, retry_after


async def consume_attempt(bucket: str, limit: int, window_seconds: int) -> dict:
    attempts, retry_after = await _count_recent(bucket, window_seconds)
    if attempts >= limit:
        return {"allowed": False, "retry_after_seconds": retry_after}
    await col("login_attempts").insert_one({"bucket": bucket, "created_at": datetime.now(timezone.utc)})
    attempts2, retry_after2 = await _count_recent(bucket, window_seconds)
    if attempts2 > limit:
        return {"allowed": False, "retry_after_seconds": retry_after2}
    return {"allowed": True, "retry_after_seconds": 0}


async def clear_attempts(bucket: str) -> None:
    await col("login_attempts").delete_many({"bucket": bucket})


async def log_rate_limited(bucket: str, description: str, ip, window_seconds: int) -> None:
    from .services.common import write_log

    since = datetime.now(timezone.utc) - timedelta(seconds=window_seconds)
    recent = await col("logs").find_one({"action": "security.rate_limited", "meta.bucket": bucket, "created_at": {"$gt": since}})
    if recent:
        return
    await write_log({"actor": "system", "action": "security.rate_limited", "message": description, "meta": {"bucket": bucket}, "ip": ip})


async def prune_security_tables() -> None:
    now = datetime.now(timezone.utc)
    await col("login_attempts").delete_many({"created_at": {"$lt": now - timedelta(days=1)}})
    await col("auth_sessions").delete_many({"expires_at": {"$lt": now}})
