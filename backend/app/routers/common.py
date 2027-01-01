"""Request helpers shared by routers: dual form/JSON bodies, auth, CSRF,
redirects and the {error,message} JSON shape the frontend expects."""

from __future__ import annotations

from fastapi import Request
from fastapi.responses import JSONResponse, RedirectResponse

from .. import security
from ..db import col


def json_response(data, status: int = 200) -> JSONResponse:
    return JSONResponse(content=data, status_code=status)


def error_response(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(content={"error": code, "message": message}, status_code=status)


async def parse_body(request: Request) -> dict:
    content_type = (request.headers.get("content-type") or "").lower()
    if "application/json" in content_type:
        try:
            data = await request.json()
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}
    try:
        form = await request.form()
        return {k: v for k, v in form.items() if isinstance(v, str)}
    except Exception:
        # Fallback for urlencoded bodies if form parsing is unavailable.
        try:
            from urllib.parse import parse_qs

            raw = (await request.body()).decode("utf-8", "replace")
            return {k: values[0] for k, values in parse_qs(raw).items() if values}
        except Exception:
            return {}


def is_json_request(request: Request) -> bool:
    return "application/json" in (request.headers.get("content-type") or "").lower()


def see_other(url: str, cookies: list[str] | None = None) -> RedirectResponse:
    response = RedirectResponse(url=url, status_code=303)
    for cookie in cookies or []:
        response.headers.append("Set-Cookie", cookie)
    return response


def with_cookies(response, cookies: list[str]):
    for cookie in cookies or []:
        response.headers.append("Set-Cookie", cookie)
    return response


async def get_member_auth(request: Request):
    token = security.request_session_token(request.headers, "member")
    session = await security.find_auth_session("member", token)
    if not session or not session.get("member_id"):
        return None
    member = await col("members").find_one({"id": session["member_id"]})
    if not member:
        return None
    return {"session": session, "member": member, "binding": f"member:{session['id']}"}


async def get_owner_auth(request: Request):
    token = security.request_session_token(request.headers, "owner")
    session = await security.find_auth_session("owner", token)
    if not session:
        return None
    return {"session": session, "binding": f"owner:{session['id']}"}


def csrf_ok(request: Request, body: dict, binding: str) -> bool:
    submitted = body.get(security.CSRF_FIELD) or request.headers.get(security.CSRF_HEADER)
    return security.verify_csrf(request.headers, submitted if isinstance(submitted, str) else None, binding)


def csrf_anon_ok(request: Request, body: dict) -> bool:
    return csrf_ok(request, body, security.ANONYMOUS)


async def require_member(request: Request):
    auth = await get_member_auth(request)
    if not auth:
        return None, error_response(401, "unauthorized", "Please log in again.")
    return auth, None


async def require_owner(request: Request):
    auth = await get_owner_auth(request)
    if not auth:
        return None, error_response(401, "unauthorized", "Please log in again.")
    return auth, None


def page_params(request: Request, default_size: int = 20):
    try:
        page = int(request.query_params.get("page", "1"))
    except ValueError:
        page = 1
    try:
        size = int(request.query_params.get("pageSize", str(default_size)))
    except ValueError:
        size = default_size
    return max(1, min(page, 100000)), max(1, min(size, 100))


def parse_int_field(body: dict, name: str):
    value = body.get(name)
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    if isinstance(value, str) and value.strip().lstrip("-").isdigit():
        return int(value.strip())
    return None
