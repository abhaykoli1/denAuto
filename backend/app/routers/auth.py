"""Member + owner authentication. Every endpoint accepts a browser form
post (redirects back with ?e=/?ok=) or a JSON body (JSON responses) —
forms are what the Next.js pages in this repo use."""

from __future__ import annotations

import secrets

from fastapi import APIRouter, Request

from .. import config, security
from ..db import col
from ..services.common import log_event, next_id, now_utc, public_member, write_log
from ..validation import (
    PASSWORD_MAX_LENGTH,
    clean_text,
    client_ip,
    is_valid_password,
    normalize_name,
    normalize_phone,
)
from .common import (
    csrf_anon_ok,
    csrf_ok,
    error_response,
    get_member_auth,
    get_owner_auth,
    is_json_request,
    json_response,
    parse_body,
    see_other,
    with_cookies,
)

router = APIRouter(tags=["auth"])

TEMP_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"


def _member_json(auth_session_id, member):
    return {"ok": True, "member": public_member(member), "sessionId": auth_session_id}


@router.get("/api/auth/member/me")
async def member_me(request: Request):
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.")
    return json_response(_member_json(auth["session"]["id"], auth["member"]))


@router.get("/api/auth/owner/me")
async def owner_me(request: Request):
    auth = await get_owner_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.")
    return json_response({"ok": True, "sessionId": auth["session"]["id"]})


@router.get("/api/members/me")
async def members_me(request: Request):
    return await member_me(request)


# --- members ------------------------------------------------------------------

def _safe_next(body: dict) -> str | None:
    """Local return path after login/register (e.g. a QR join page). Open redirects are rejected."""
    value = body.get("next") if isinstance(body, dict) else None
    if isinstance(value, str) and 1 < len(value) <= 300 and value.startswith("/") and not value.startswith("//") and "\\" not in value:
        return value
    return None


def _next_qs(body: dict) -> str:
    from urllib.parse import quote

    nxt = _safe_next(body)
    return f"&next={quote(nxt, safe='')}" if nxt else ""


@router.post("/api/members/auth/login")
async def member_login(request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    ip = client_ip(request.headers)
    if not csrf_anon_ok(request, body):
        return json_response({"ok": False, "error": "csrf"}, 403) if as_json else see_other(f"/members/login?e=csrf{_next_qs(body)}")

    phone = normalize_phone(body.get("phone", "") if isinstance(body.get("phone"), str) else "")
    password = body.get("password", "") if isinstance(body.get("password"), str) else ""
    if not phone or not password:
        return error_response(400, "invalid", "Wrong mobile number or password.") if as_json else see_other(f"/members/login?e=invalid{_next_qs(body)}")

    account_bucket = f"login:member:{phone}"
    ip_bucket = f"login:ip:{ip or 'unknown'}"
    window = config.RATE_LIMITS["window_seconds"]
    by_account = await security.consume_attempt(account_bucket, config.RATE_LIMITS["per_account"], window)
    by_ip = await security.consume_attempt(ip_bucket, config.RATE_LIMITS["per_ip"], window)
    if not by_account["allowed"] or not by_ip["allowed"]:
        await security.log_rate_limited(
            ip_bucket if by_account["allowed"] else account_bucket,
            f"Member login blocked after too many attempts ({'address ' + (ip or 'unknown') if by_account['allowed'] else phone})",
            ip,
            window,
        )
        return error_response(429, "rate_limited", "Too many attempts. Please wait 15 minutes and try again.") if as_json else see_other(f"/members/login?e=rate_limited{_next_qs(body)}")

    member = await col("members").find_one({"phone": phone})
    if member:
        password_ok = security.verify_password(password, member["password_hash"])
    else:
        await security.burn_password_check(password)
        password_ok = False
    if not member or not password_ok:
        await log_event({"actor": "system", "action": "member.login_failed", "member_id": member["id"] if member else None, "message": f"Failed member login for {phone}", "ip": ip})
        return error_response(401, "invalid", "Wrong mobile number or password.") if as_json else see_other(f"/members/login?e=invalid{_next_qs(body)}")

    await security.clear_attempts(account_bucket)
    token = await security.create_auth_session("member", member["id"], config.MEMBER_SESSION_SECONDS, next_id)
    await log_event({"actor": "member", "action": "member.login", "member_id": member["id"], "message": f"{member['name']} logged in", "ip": ip})
    context = security.cookie_context(request.headers)
    cookie = security.build_cookie(security.cookie_name("member", context), token, context, config.MEMBER_SESSION_SECONDS)
    if as_json:
        session = await security.find_auth_session("member", token)
        data = _member_json(session["id"] if session else 0, member)
        data["redirect"] = _safe_next(body) or "/members"
        return with_cookies(json_response(data), [cookie])
    return see_other(_safe_next(body) or "/members", [cookie])


@router.post("/api/members/auth/register")
async def member_register(request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    ip = client_ip(request.headers)
    if not csrf_anon_ok(request, body):
        return error_response(403, "csrf", "Security check failed. Please try again.") if as_json else see_other("/members/register?e=csrf")

    raw_name = body.get("name", "") if isinstance(body.get("name"), str) else ""
    raw_phone = body.get("phone", "") if isinstance(body.get("phone"), str) else ""
    from urllib.parse import quote

    def back(code: str):
        if as_json:
            return error_response(400, code, code)
        return see_other(f"/members/register?e={code}&name={quote(raw_name[:60])}&phone={quote(raw_phone[:20])}{_next_qs(body)}")

    name = normalize_name(raw_name)
    if not name:
        return back("bad_name")
    phone = normalize_phone(raw_phone)
    if not phone:
        return back("bad_phone")
    password = body.get("password", "") if isinstance(body.get("password"), str) else ""
    if not is_valid_password(password):
        return back("bad_password")
    if password != (body.get("confirm", "") if isinstance(body.get("confirm"), str) else ""):
        return back("password_mismatch")

    bucket = f"register:ip:{ip or 'unknown'}"
    limit = await security.consume_attempt(bucket, config.RATE_LIMITS["registrations_per_ip_per_hour"], 3600)
    if not limit["allowed"]:
        await security.log_rate_limited(bucket, f"Registration blocked after too many attempts (address {ip or 'unknown'})", ip, 3600)
        return back("rate_limited")

    if await col("members").find_one({"phone": phone}):
        return back("phone_taken")

    member_doc = {
        "id": await next_id("members"),
        "name": name,
        "phone": phone,
        "password_hash": security.hash_password(password),
        "credit_paise": 0,
        "created_at": now_utc(),
    }
    try:
        await col("members").insert_one(member_doc)
    except Exception:
        return back("phone_taken")
    await write_log({"actor": "member", "action": "member.registered", "member_id": member_doc["id"], "message": f"{name} ({phone}) registered", "ip": ip})

    token = await security.create_auth_session("member", member_doc["id"], config.MEMBER_SESSION_SECONDS, next_id)
    context = security.cookie_context(request.headers)
    cookie = security.build_cookie(security.cookie_name("member", context), token, context, config.MEMBER_SESSION_SECONDS)
    if as_json:
        session = await security.find_auth_session("member", token)
        data = _member_json(session["id"] if session else 0, member_doc)
        data["redirect"] = _safe_next(body) or "/members"
        return with_cookies(json_response(data), [cookie])
    return see_other(_safe_next(body) or "/members?ok=welcome", [cookie])


@router.post("/api/members/auth/logout")
async def member_logout(request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    context = security.cookie_context(request.headers)
    clear = security.expire_cookie(security.cookie_name("member", context), context)
    auth = await get_member_auth(request)
    if not auth:
        return with_cookies(json_response({"ok": True}), clear) if as_json else see_other("/members/login", clear)
    if not csrf_ok(request, body, auth["binding"]):
        return error_response(403, "csrf", "Security check failed.") if as_json else see_other("/members?e=csrf")
    await security.revoke_auth_session(auth["session"]["id"])
    await log_event({"actor": "member", "action": "member.logout", "member_id": auth["member"]["id"], "message": f"{auth['member']['name']} logged out", "ip": client_ip(request.headers)})
    return with_cookies(json_response({"ok": True}), clear) if as_json else see_other("/members/login?ok=logged_out", clear)


@router.post("/api/members/auth/password")
async def member_password(request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.") if as_json else see_other("/members/login")
    if not csrf_ok(request, body, auth["binding"]):
        return error_response(403, "csrf", "Security check failed.") if as_json else see_other("/members/account?e=csrf")

    current = body.get("current", "") if isinstance(body.get("current"), str) else ""
    new_password = body.get("password", "") if isinstance(body.get("password"), str) else ""
    if not is_valid_password(new_password):
        return error_response(400, "bad_password", "Your password must be at least 8 characters.") if as_json else see_other("/members/account?e=bad_password")
    if new_password != (body.get("confirm", "") if isinstance(body.get("confirm"), str) else ""):
        return error_response(400, "password_mismatch", "The two passwords do not match.") if as_json else see_other("/members/account?e=password_mismatch")

    ip = client_ip(request.headers)
    bucket = f"password:member:{auth['member']['id']}"
    limit = await security.consume_attempt(bucket, config.RATE_LIMITS["per_account"], config.RATE_LIMITS["window_seconds"])
    if not limit["allowed"]:
        await security.log_rate_limited(bucket, f"Password change blocked after too many attempts ({auth['member']['name']})", ip, config.RATE_LIMITS["window_seconds"])
        return error_response(429, "rate_limited", "Too many attempts. Please wait and try again.") if as_json else see_other("/members/account?e=rate_limited")

    if not security.verify_password(current, auth["member"]["password_hash"]):
        return error_response(401, "wrong_password", "Your current password is not right.") if as_json else see_other("/members/account?e=wrong_password")

    await col("members").update_one({"id": auth["member"]["id"]}, {"$set": {"password_hash": security.hash_password(new_password)}})
    await security.revoke_other_member_sessions(auth["member"]["id"], auth["session"]["id"])
    await security.clear_attempts(bucket)
    await write_log({"actor": "member", "action": "member.password_changed", "member_id": auth["member"]["id"], "message": f"{auth['member']['name']} changed their password", "ip": ip})
    return json_response({"ok": True}) if as_json else see_other("/members/account?ok=password_changed")


# --- owner --------------------------------------------------------------------

@router.post("/api/owner/auth/login")
async def owner_login(request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    ip = client_ip(request.headers)
    if not csrf_anon_ok(request, body):
        return error_response(403, "csrf", "Security check failed. Please try again.") if as_json else see_other("/owner/login?e=csrf")

    username = clean_text(body.get("username"), 80)
    password = body.get("password", "") if isinstance(body.get("password"), str) else ""
    if not username or not password:
        return error_response(400, "invalid", "Wrong username or password.") if as_json else see_other("/owner/login?e=invalid")

    ip_bucket = f"login:owner:ip:{ip or 'unknown'}"
    global_bucket = "login:owner"
    window = config.RATE_LIMITS["window_seconds"]
    by_ip = await security.consume_attempt(ip_bucket, config.RATE_LIMITS["per_account"], window)
    overall = await security.consume_attempt(global_bucket, config.RATE_LIMITS["global_owner_attempts"], window)
    if not by_ip["allowed"] or not overall["allowed"]:
        await security.log_rate_limited(global_bucket if by_ip["allowed"] else ip_bucket, f"Owner login blocked after too many attempts (address {ip or 'unknown'})", ip, window)
        return error_response(429, "rate_limited", "Too many attempts. Please wait 15 minutes and try again.") if as_json else see_other("/owner/login?e=rate_limited")

    check = security.verify_owner_credentials(username, password)
    if check == "not_configured":
        return error_response(503, "not_configured", "Owner sign-in is not set up on this server yet.") if as_json else see_other("/owner/login?e=not_configured")
    if check != "ok":
        await log_event({"actor": "system", "action": "owner.login_failed", "message": "Failed owner login", "ip": ip})
        return error_response(401, "invalid", "Wrong username or password.") if as_json else see_other("/owner/login?e=invalid")

    await security.clear_attempts(ip_bucket)
    token = await security.create_auth_session("owner", None, config.OWNER_SESSION_SECONDS, next_id)
    await log_event({"actor": "owner", "action": "owner.login", "message": "Owner logged in", "ip": ip})
    context = security.cookie_context(request.headers)
    cookie = security.build_cookie(security.cookie_name("owner", context), token, context, config.OWNER_SESSION_SECONDS)
    if as_json:
        session = await security.find_auth_session("owner", token)
        return with_cookies(json_response({"ok": True, "sessionId": session["id"] if session else 0}), [cookie])
    return see_other("/owner", [cookie])


@router.post("/api/owner/auth/logout")
async def owner_logout(request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    context = security.cookie_context(request.headers)
    clear = security.expire_cookie(security.cookie_name("owner", context), context)
    auth = await get_owner_auth(request)
    if not auth:
        return with_cookies(json_response({"ok": True}), clear) if as_json else see_other("/owner/login", clear)
    if not csrf_ok(request, body, auth["binding"]):
        return error_response(403, "csrf", "Security check failed.") if as_json else see_other("/owner")
    await security.revoke_auth_session(auth["session"]["id"])
    await log_event({"actor": "owner", "action": "owner.logout", "message": "Owner logged out", "ip": client_ip(request.headers)})
    return with_cookies(json_response({"ok": True}), clear) if as_json else see_other("/owner/login?ok=logged_out", clear)


async def reset_member_password(member_id: int, ip=None):
    member = await col("members").find_one({"id": member_id})
    if not member:
        return {"ok": False, "code": "member_not_found"}
    temporary = "".join(secrets.choice(TEMP_ALPHABET) for _ in range(10))
    await col("members").update_one({"id": member_id}, {"$set": {"password_hash": security.hash_password(temporary)}})
    await write_log({"actor": "owner", "action": "member.password_reset", "member_id": member_id, "message": f"Owner reset the password for {member['name']}", "ip": ip})
    await security.revoke_member_sessions(member_id)
    return {"ok": True, "temporary_password": temporary, "member_name": member["name"]}
