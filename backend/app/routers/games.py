"""Games endpoints: member start/stop (form + JSON), player count changes,
running game, and live table views."""

from __future__ import annotations

from fastapi import APIRouter, Request

from ..db import using_fallback
from ..services.common import get_settings, iso, list_game_types, now_utc, settings_view
from ..services.games import (
    get_running_game_for_member,
    join_game,
    leave_game,
    list_tables_with_games,
    remove_member_slot,
    set_player_count,
    settle_game,
    start_game,
    sweep_expired_games,
)
from ..services.reports import get_bill, list_bills, list_topups
from ..validation import client_ip, parse_id
from .common import (
    csrf_ok,
    error_response,
    get_member_auth,
    get_owner_auth,
    is_json_request,
    json_response,
    page_params,
    parse_body,
    parse_int_field,
    see_other,
)

router = APIRouter(tags=["games"])


@router.get("/api/health")
async def health():
    return json_response({"ok": True, "db": "in-memory-fallback" if using_fallback() else "mongodb", "serverNow": iso(now_utc())})


@router.get("/api/settings")
async def settings_endpoint():
    return json_response(settings_view(await get_settings()))


@router.get("/api/games")
async def public_games():
    return json_response(await list_game_types())


@router.get("/api/tables")
async def public_tables():
    await sweep_expired_games()
    return json_response(await list_tables_with_games(owner_view=False))


@router.get("/api/tables/live")
async def live_tables(request: Request):
    owner = await get_owner_auth(request)
    member = await get_member_auth(request)
    if not owner and not member:
        # Public visitors still see availability (no member details).
        await sweep_expired_games()
        return json_response(await list_tables_with_games(owner_view=False))
    await sweep_expired_games()
    return json_response(await list_tables_with_games(owner_view=bool(owner)))


async def _start(request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.") if as_json else see_other("/members/login")
    if not csrf_ok(request, body, auth["binding"]):
        return error_response(403, "csrf", "Security check failed. Please try again.") if as_json else see_other("/members?e=csrf")

    table_id = parse_id(body.get("tableId") or body.get("table_id"))
    if not table_id:
        return error_response(400, "table_unavailable", "That table is not available right now.") if as_json else see_other("/members?e=table_unavailable")
    player_count = parse_int_field(body, "playerCount")
    if player_count is None and body.get("playerCount") not in (None, ""):
        return error_response(400, "invalid_players", "Pick how many players are playing.") if as_json else see_other("/members?e=invalid_players")

    ok, result = await start_game(member_id=auth["member"]["id"], table_id=table_id, player_count=player_count, ip=client_ip(request.headers))
    if ok:
        if as_json:
            return json_response({"ok": True, "sessionId": result["id"]})
        return see_other("/members")
    code = result["code"] if isinstance(result, dict) else result
    messages = {
        "member_busy": "You already have a game running.",
        "table_busy": "That table was just taken. Please pick another one.",
        "game_unavailable": "That game is not available right now.",
        "table_unavailable": "That table is not available right now.",
        "invalid_players": "That player count is not allowed on this table.",
        "low_credit": "You do not have enough credit to start a game.",
    }
    if as_json:
        payload = {"error": code, "message": messages.get(code, "Could not start the game."), "ok": False}
        if isinstance(result, dict) and "required_paise" in result:
            payload["requiredPaise"] = result["required_paise"]
        return json_response(payload, 400)
    return see_other(f"/members?e={code}")


@router.post("/api/members/game/start")
async def member_start_form(request: Request):
    return await _start(request)


@router.post("/api/games/start")
async def game_start_json(request: Request):
    return await _start(request)


async def _stop(request: Request, body: dict, auth):
    as_json = is_json_request(request)
    hint = parse_id(body.get("sessionId") or body.get("session_id"))
    running = await get_running_game_for_member(auth["member"]["id"])
    session_id = (running["sessionId"] if running else hint)
    if not session_id:
        return error_response(400, "no_game", "You have no game running.") if as_json else see_other("/members?e=no_game")
    result = await settle_game(session_id, {"by": "member", "member_id": auth["member"]["id"]}, client_ip(request.headers))
    if result["status"] == "not_found":
        return error_response(404, "no_game", "You have no game running.") if as_json else see_other("/members?e=no_game")
    if as_json:
        data = {"ok": True, "sessionId": session_id, "alreadyStopped": result["status"] == "already_settled"}
        if result["status"] == "settled":
            data.update(bill=result["bill"])
        return json_response(data)
    return see_other(f"/members/bills/{session_id}{' ?stopped=1'.strip() if result['status'] == 'settled' else ''}")


@router.post("/api/members/game/stop")
async def member_stop_form(request: Request):
    body = await parse_body(request)
    auth = await get_member_auth(request)
    if not auth:
        return see_other("/members/login")
    if not csrf_ok(request, body, auth["binding"]):
        return see_other("/members?e=csrf")
    return await _stop(request, body, auth)


@router.post("/api/games/stop")
async def game_stop_json(request: Request):
    body = await parse_body(request)
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.")
    if not csrf_ok(request, body, auth["binding"]):
        return error_response(403, "csrf", "Security check failed. Please try again.")
    return await _stop(request, body, auth)


async def _join(request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth = await get_member_auth(request)
    table_id = parse_id(body.get("tableId") or body.get("table_id"))
    join_path = f"/members/join?table={table_id}" if table_id else "/members"
    if not auth:
        if as_json:
            return error_response(401, "unauthorized", "Please log in again.")
        from urllib.parse import quote

        return see_other(f"/members/login?next={quote(join_path, safe='')}")
    if not csrf_ok(request, body, auth["binding"]):
        return error_response(403, "csrf", "Security check failed. Please try again.") if as_json else see_other(f"{join_path}&e=csrf" if table_id else "/members?e=csrf")
    if not table_id:
        return error_response(400, "table_unavailable", "That table is not available right now.") if as_json else see_other("/members?e=table_unavailable")
    ok, result = await join_game(member_id=auth["member"]["id"], table_id=table_id, ip=client_ip(request.headers))
    if ok:
        if as_json:
            session = result["session"]
            return json_response({"ok": True, "sessionId": session["id"], "status": result["status"], "slot": result["slot"], "playerCount": int(session.get("player_count", 1))})
        return see_other("/members")
    code = result["code"] if isinstance(result, dict) else result
    messages = {
        "member_busy": "You already have a game running on another table.",
        "table_full": "All slots on this table are taken.",
        "game_unavailable": "That game is not available right now.",
        "table_unavailable": "That table is not available right now.",
        "low_credit": "You need more credit to take a slot. Ask the desk to top up.",
        "member_not_found": "Please log in again.",
    }
    if as_json:
        payload = {"error": code, "message": messages.get(code, "Could not join this table."), "ok": False}
        if isinstance(result, dict) and "required_paise" in result:
            payload["requiredPaise"] = result["required_paise"]
        return json_response(payload, 400)
    return see_other(f"/members/join?table={table_id}&e={code}")


@router.post("/api/games/join")
async def game_join_json(request: Request):
    return await _join(request)


@router.post("/api/members/game/join")
async def member_join_form(request: Request):
    return await _join(request)


async def _leave(request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.") if as_json else see_other("/members/login")
    if not csrf_ok(request, body, auth["binding"]):
        return error_response(403, "csrf", "Security check failed. Please try again.") if as_json else see_other("/members?e=csrf")
    ok, result = await leave_game(member_id=auth["member"]["id"], ip=client_ip(request.headers))
    if not ok:
        return error_response(400, result, "You have no game running.") if as_json else see_other("/members?e=no_game")
    if as_json:
        data = {"ok": True, "status": result["status"]}
        if result["status"] == "stopped":
            data["sessionId"] = result["session_id"]
            if result.get("result", {}).get("status") == "settled":
                data["bill"] = result["result"]["bill"]
        else:
            data["sessionId"] = result["session"]["id"]
            data["playerCount"] = int(result["session"].get("player_count", 1))
        return json_response(data)
    if result["status"] == "stopped" and result.get("result", {}).get("status") == "settled":
        return see_other(f"/members/bills/{result['session_id']}?stopped=1")
    return see_other("/members")


@router.post("/api/games/leave")
async def game_leave_json(request: Request):
    return await _leave(request)


@router.post("/api/members/game/leave")
async def member_leave_form(request: Request):
    return await _leave(request)


async def _remove_slot(request: Request, session_hint: int | None = None):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.") if as_json else see_other("/members/login")
    if not csrf_ok(request, body, auth["binding"]):
        return error_response(403, "csrf", "Security check failed. Please try again.") if as_json else see_other("/members?e=csrf")
    session_id = session_hint or parse_id(body.get("sessionId") or body.get("session_id"))
    target_id = parse_id(body.get("memberId") or body.get("member_id"))
    if not session_id or not target_id:
        return error_response(400, "not_found", "Could not remove that player.") if as_json else see_other("/members?e=not_found")
    ok, result = await remove_member_slot(session_id, actor_member_id=auth["member"]["id"], target_member_id=target_id, ip=client_ip(request.headers))
    if not ok:
        messages = {"not_found": "That player is no longer on this table.", "cannot_remove_payer": "The player who started the table pays and cannot be removed — stop the game instead."}
        return error_response(400, result, messages.get(result, "Could not remove that player.")) if as_json else see_other("/members?e=not_found")
    if as_json:
        return json_response({"ok": True, "sessionId": session_id, "playerCount": int(result.get("player_count", 1))})
    return see_other("/members")


@router.post("/api/games/{session_id}/slots/remove")
async def game_remove_slot_json(session_id: int, request: Request):
    return await _remove_slot(request, session_hint=session_id)


@router.post("/api/members/game/remove-slot")
async def member_remove_slot_form(request: Request):
    return await _remove_slot(request)


@router.post("/api/games/{session_id}/players")
async def change_players_json(session_id: int, request: Request):
    body = await parse_body(request)
    member_auth = await get_member_auth(request)
    owner_auth = await get_owner_auth(request)
    if not member_auth and not owner_auth:
        return error_response(401, "unauthorized", "Please log in again.")
    binding = member_auth["binding"] if member_auth else owner_auth["binding"]
    if not csrf_ok(request, body, binding):
        return error_response(403, "csrf", "Security check failed. Please try again.")
    player_count = parse_int_field(body, "playerCount")
    if player_count is None and isinstance(body.get("delta"), int):
        current = await get_running_game_for_member(member_auth["member"]["id"]) if member_auth else None
        base = current["playerCount"] if current else 0
        player_count = base + int(body["delta"])
    if player_count is None:
        return error_response(400, "invalid_players", "Pick how many players are playing.")
    ok, result = await set_player_count(
        session_id,
        player_count,
        by_member_id=member_auth["member"]["id"] if member_auth else None,
        by_owner=bool(owner_auth),
        ip=client_ip(request.headers),
    )
    if not ok:
        return error_response(400, result, "Could not change the player count.")
    running = await get_running_game_for_member(result["member_id"])
    return json_response({"ok": True, "session": running})


@router.post("/api/members/game/players")
async def change_players_form(request: Request):
    body = await parse_body(request)
    auth = await get_member_auth(request)
    if not auth:
        return see_other("/members/login")
    if not csrf_ok(request, body, auth["binding"]):
        return see_other("/members?e=csrf")
    session_id = parse_id(body.get("sessionId"))
    player_count = parse_int_field(body, "playerCount")
    if not session_id or player_count is None:
        return see_other("/members?e=invalid_players")
    ok, _ = await set_player_count(session_id, player_count, by_member_id=auth["member"]["id"], ip=client_ip(request.headers))
    return see_other("/members" if ok else "/members?e=invalid_players")


@router.get("/api/members/me/running-game")
async def my_running_game(request: Request):
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.")
    await sweep_expired_games()
    running = await get_running_game_for_member(auth["member"]["id"])
    return json_response(running)  # null when no game running


@router.get("/api/members/me")
async def my_profile(request: Request):
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.")
    from ..services.common import public_member

    return json_response(public_member(auth["member"]))


@router.get("/api/members/me/bills")
async def my_bills(request: Request):
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.")
    page, size = page_params(request)
    return json_response(await list_bills(member_id=auth["member"]["id"], page=page, page_size=size))


@router.get("/api/members/me/topups")
async def my_topups(request: Request):
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.")
    page, size = page_params(request)
    return json_response(await list_topups(member_id=auth["member"]["id"], page=page, page_size=size))


@router.get("/api/members/me/bills/{bill_id}")
async def my_bill(bill_id: int, request: Request):
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.")
    bill = await get_bill(bill_id, auth["member"]["id"])
    if not bill:
        return error_response(404, "not_found", "Bill not found.")
    return json_response(bill)
