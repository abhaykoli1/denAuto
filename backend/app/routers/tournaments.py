"""Tournament endpoints (member registration + owner management)."""

from __future__ import annotations

from fastapi import APIRouter, Request

from ..db import col
from ..services.tournaments import (
    assign_table,
    create_tournament,
    finish_match,
    generate_bracket,
    generate_league_fixtures,
    get_tournament,
    list_tournaments,
    payout_prize,
    register_member,
    set_tournament_status,
    start_match,
    withdraw_member,
)
from ..validation import client_ip, parse_id, parse_rupees_to_paise
from .common import (
    csrf_ok,
    error_response,
    get_member_auth,
    get_owner_auth,
    is_json_request,
    json_response,
    parse_body,
    parse_int_field,
    see_other,
)

router = APIRouter(tags=["tournaments"])


@router.get("/api/tournaments")
async def tournaments_list(request: Request):
    return json_response(await list_tournaments())


@router.get("/api/tournaments/{tournament_id}")
async def tournament_detail(tournament_id: int):
    detail = await get_tournament(tournament_id)
    if not detail:
        return error_response(404, "not_found", "Tournament not found.")
    return json_response(detail)


@router.post("/api/tournaments/{tournament_id}/register")
async def register(tournament_id: int, request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.") if as_json else see_other("/members/login")
    if not csrf_ok(request, body, auth["binding"]):
        return error_response(403, "csrf", "Security check failed. Please try again.") if as_json else see_other(f"/members/tournaments/{tournament_id}?e=csrf")
    result = await register_member(tournament_id, auth["member"]["id"], ip=client_ip(request.headers))
    if not result["ok"]:
        msgs = {"not_found": "Tournament not found.", "registration_closed": "Registration is closed for this tournament.", "tournament_full": "This tournament is full.", "low_credit": "You do not have enough credit for the entry fee.", "member_not_found": "That member no longer exists."}
        return error_response(400, result["code"], msgs.get(result["code"], "Could not register.")) if as_json else see_other(f"/members/tournaments/{tournament_id}?e={result['code']}")
    if as_json:
        return json_response({"ok": True, "entry": result.get("entry"), "duplicate": result.get("duplicate", False)})
    return see_other(f"/members/tournaments/{tournament_id}?ok=registered")


@router.post("/api/tournaments/{tournament_id}/withdraw")
async def withdraw(tournament_id: int, request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.") if as_json else see_other("/members/login")
    if not csrf_ok(request, body, auth["binding"]):
        return error_response(403, "csrf", "Security check failed. Please try again.") if as_json else see_other(f"/members/tournaments/{tournament_id}?e=csrf")
    result = await withdraw_member(tournament_id, auth["member"]["id"], ip=client_ip(request.headers))
    if not result["ok"]:
        return error_response(400, result["code"], "Could not withdraw.") if as_json else see_other(f"/members/tournaments/{tournament_id}?e={result['code']}")
    return json_response({"ok": True}) if as_json else see_other(f"/members/tournaments/{tournament_id}?ok=withdrawn")


async def _owner_guard(request: Request, body: dict):
    auth = await get_owner_auth(request)
    if not auth:
        return None, error_response(401, "unauthorized", "Please log in again.")
    if not csrf_ok(request, body, auth["binding"]):
        return None, error_response(403, "csrf", "Security check failed. Please try again.")
    return auth, None


def _owner_redirect(request_as_json: bool, ok_url: str, err_url_code: str, code: str, tid: int | None = None):
    if request_as_json:
        return error_response(400, code, code)
    base = ok_url.split("?")[0]
    return see_other(f"{base}?e={code}")


@router.post("/api/owner/tournaments")
async def owner_create_tournament(request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth, err = await _owner_guard(request, body)
    if err:
        return err if as_json else see_other("/owner/tournaments?e=csrf")
    fee = 0
    if isinstance(body.get("entryFeePaise"), int):
        fee = body["entryFeePaise"]
    elif isinstance(body.get("entryFeeRupees"), str) and body["entryFeeRupees"].strip():
        parsed = parse_rupees_to_paise(body["entryFeeRupees"])
        if parsed is None:
            return _owner_redirect(as_json, "/owner/tournaments", "invalid", "invalid_entry_fee") if as_json else see_other("/owner/tournaments?e=invalid_entry_fee")
        fee = parsed
    prize = 0
    if isinstance(body.get("prizePaise"), int):
        prize = body["prizePaise"]
    elif isinstance(body.get("prizeRupees"), str) and body["prizeRupees"].strip():
        parsed = parse_rupees_to_paise(body["prizeRupees"])
        if parsed is None:
            return _owner_redirect(as_json, "/owner/tournaments", "invalid", "invalid_prize") if as_json else see_other("/owner/tournaments?e=invalid_prize")
        prize = parsed
    max_players = parse_int_field(body, "maxPlayers") or 32
    scheduled = body.get("scheduledAt") if isinstance(body.get("scheduledAt"), str) and body["scheduledAt"].strip() else None
    result = await create_tournament(
        {
            "name": body.get("name"),
            "description": body.get("description"),
            "format": body.get("format", "knockout"),
            "game_type": body.get("gameType", "snooker"),
            "entry_fee_paise": fee,
            "prize_paise": prize,
            "max_players": max_players,
            "scheduled_at": scheduled,
        },
        ip=client_ip(request.headers),
    )
    if not result["ok"]:
        return error_response(400, "invalid", "Check the tournament name, format and player limit.") if as_json else see_other("/owner/tournaments?e=invalid")
    if as_json:
        return json_response({"ok": True, "tournament": result["tournament"]})
    return see_other(f"/owner/tournaments/{result['tournament']['id']}")


@router.post("/api/owner/tournaments/{tournament_id}/status")
async def owner_status(tournament_id: int, request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth, err = await _owner_guard(request, body)
    if err:
        return err if as_json else see_other(f"/owner/tournaments/{tournament_id}?e=csrf")
    status = body.get("status")
    result = await set_tournament_status(tournament_id, status if isinstance(status, str) else "", ip=client_ip(request.headers))
    if not result["ok"]:
        return error_response(400, result["code"], result["code"]) if as_json else see_other(f"/owner/tournaments/{tournament_id}?e={result['code']}")
    return json_response({"ok": True, "tournament": result["tournament"]}) if as_json else see_other(f"/owner/tournaments/{tournament_id}")


@router.post("/api/owner/tournaments/{tournament_id}/generate-bracket")
async def owner_generate_bracket(tournament_id: int, request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth, err = await _owner_guard(request, body)
    if err:
        return err if as_json else see_other(f"/owner/tournaments/{tournament_id}?e=csrf")
    result = await generate_bracket(tournament_id, ip=client_ip(request.headers))
    if not result["ok"]:
        return error_response(400, result["code"], result["code"]) if as_json else see_other(f"/owner/tournaments/{tournament_id}?e={result['code']}")
    return json_response({"ok": True, "detail": result["detail"]}) if as_json else see_other(f"/owner/tournaments/{tournament_id}")


@router.post("/api/owner/tournaments/{tournament_id}/generate-fixtures")
async def owner_generate_fixtures(tournament_id: int, request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth, err = await _owner_guard(request, body)
    if err:
        return err if as_json else see_other(f"/owner/tournaments/{tournament_id}?e=csrf")
    result = await generate_league_fixtures(tournament_id, ip=client_ip(request.headers))
    if not result["ok"]:
        return error_response(400, result["code"], result["code"]) if as_json else see_other(f"/owner/tournaments/{tournament_id}?e={result['code']}")
    return json_response({"ok": True, "detail": result["detail"]}) if as_json else see_other(f"/owner/tournaments/{tournament_id}")


@router.post("/api/owner/tournaments/matches/{match_id}/start")
async def owner_start_match(match_id: int, request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth, err = await _owner_guard(request, body)
    if err:
        return err if as_json else see_other("/owner/tournaments?e=csrf")
    match = await col("tournament_matches").find_one({"id": match_id})
    table_id = parse_id(body.get("tableId"))
    if not table_id:
        return error_response(400, "invalid_table", "Pick a table for this match.") if as_json else see_other("/owner/tournaments?e=invalid_table")
    result = await start_match(match_id, table_id, ip=client_ip(request.headers))
    if not result["ok"]:
        tid = match["tournament_id"] if match else 0
        return error_response(400, result["code"], result["code"]) if as_json else see_other(f"/owner/tournaments/{tid}?e={result['code']}")
    if as_json:
        return json_response({"ok": True, "match": result["match"]})
    return see_other(f"/owner/tournaments/{match['tournament_id']}")


@router.post("/api/owner/tournaments/matches/{match_id}/finish")
async def owner_finish_match(match_id: int, request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth, err = await _owner_guard(request, body)
    if err:
        return err if as_json else see_other("/owner/tournaments?e=csrf")
    match = await col("tournament_matches").find_one({"id": match_id})
    winner_id = parse_id(body.get("winnerId"))
    if not match or not winner_id:
        return error_response(400, "invalid_winner", "Pick the winner of this match.") if as_json else see_other("/owner/tournaments?e=invalid_winner")
    def _score(name):
        v = body.get(name)
        if isinstance(v, int):
            return v
        if isinstance(v, str) and v.strip() and v.strip().lstrip("-").isdigit():
            return int(v.strip())
        return v if isinstance(v, str) and v.strip() else None

    result = await finish_match(match_id, winner_id, _score("score1"), _score("score2"), ip=client_ip(request.headers))
    if not result["ok"]:
        return error_response(400, result["code"], result["code"]) if as_json else see_other(f"/owner/tournaments/{match['tournament_id']}?e={result['code']}")
    return json_response({"ok": True, "match": result["match"]}) if as_json else see_other(f"/owner/tournaments/{match['tournament_id']}")


@router.post("/api/owner/tournaments/matches/{match_id}/assign")
async def owner_assign(match_id: int, request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth, err = await _owner_guard(request, body)
    if err:
        return err if as_json else see_other("/owner/tournaments?e=csrf")
    match = await col("tournament_matches").find_one({"id": match_id})
    table_id = parse_id(body.get("tableId"))
    result = await assign_table(match_id, table_id, ip=client_ip(request.headers))
    if not result["ok"]:
        return error_response(400, result["code"], result["code"]) if as_json else see_other("/owner/tournaments?e=invalid")
    return json_response({"ok": True}) if as_json else see_other(f"/owner/tournaments/{match['tournament_id']}")


@router.post("/api/owner/tournaments/{tournament_id}/payout-prize")
async def owner_payout(tournament_id: int, request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth, err = await _owner_guard(request, body)
    if err:
        return err if as_json else see_other(f"/owner/tournaments/{tournament_id}?e=csrf")
    result = await payout_prize(tournament_id, ip=client_ip(request.headers))
    if not result["ok"]:
        return error_response(400, result["code"], result["code"]) if as_json else see_other(f"/owner/tournaments/{tournament_id}?e={result['code']}")
    return json_response({"ok": True, "duplicate": result.get("duplicate", False)}) if as_json else see_other(f"/owner/tournaments/{tournament_id}")
