"""Owner dashboard API: live snapshot, credit, stop, tables + pricing,
settings, members/bills/logs reads, manual light toggle."""

from __future__ import annotations

from fastapi import APIRouter, Request
from pymongo import ReturnDocument

from ..billing import (
    LIMITS,
    is_valid_extra_rate,
    is_valid_min_balance,
    is_valid_rate_per_min,
)
from ..db import col
from ..services.common import get_settings, iso, next_id, now_utc, settings_view, write_log
from ..services.credits import add_credit
from ..services.lights import set_light
from ..services.games import settle_game
from ..services.reports import (
    get_daily_revenue,
    get_live_snapshot,
    get_stats,
    list_bills,
    list_logs,
    list_members_for_owner,
    list_topups,
)
from ..validation import clean_note, clean_text, client_ip, parse_id, parse_rupees_to_paise, valid_idempotency_key
from .auth import reset_member_password
from .common import (
    csrf_ok,
    error_response,
    get_owner_auth,
    json_response,
    page_params,
    parse_body,
    parse_int_field,
)

router = APIRouter(tags=["owner"])


async def _owner(request: Request):
    return await get_owner_auth(request)


async def _guard(request: Request, body: dict, mutation: bool):
    auth = await _owner(request)
    if not auth:
        return None, error_response(401, "unauthorized", "Please log in again.")
    if mutation and not csrf_ok(request, body, auth["binding"]):
        return None, error_response(403, "csrf", "Security check failed, so nothing was changed. Reload the page and try again.")
    return auth, None


@router.get("/api/owner/live")
async def owner_live(request: Request):
    auth, err = await _guard(request, {}, mutation=False)
    if err:
        return err
    return json_response(await get_live_snapshot())


@router.post("/api/owner/credit")
async def owner_credit(request: Request):
    body = await parse_body(request)
    auth, err = await _guard(request, body, mutation=True)
    if err:
        return err
    member_id = parse_id(body.get("memberId") or body.get("member_id"))
    if not member_id:
        return error_response(400, "member_not_found", "That member no longer exists.")
    if isinstance(body.get("amountPaise"), int):
        amount = body["amountPaise"]
    elif isinstance(body.get("amountRupees"), str):
        amount = parse_rupees_to_paise(body["amountRupees"])
    else:
        amount = None
    if amount is None:
        return error_response(400, "invalid_amount", "Enter an amount in rupees, for example 500 or 250.50.")
    key = body.get("requestId") or body.get("idempotencyKey")
    result = await add_credit(
        member_id=member_id,
        amount_paise=amount,
        note=clean_note(body.get("note")),
        idempotency_key=key if valid_idempotency_key(key) else None,
        ip=client_ip(request.headers),
    )
    if not result["ok"]:
        messages = {
            "member_not_found": "That member no longer exists.",
            "invalid_amount": "Enter an amount in rupees, for example 500 or 250.50.",
            "too_small": "The smallest top-up is ₹1.",
            "too_large": "The largest single top-up is ₹1,00,000.",
            "balance_limit": "A member can hold at most ₹10,00,000 of credit.",
        }
        return error_response(400, result["code"], messages.get(result["code"], "Could not add credit."))
    return json_response({"ok": True, "balanceAfterPaise": result["balance_after_paise"], "duplicate": result["duplicate"]})


@router.post("/api/owner/reset-password")
async def owner_reset(request: Request):
    body = await parse_body(request)
    auth, err = await _guard(request, body, mutation=True)
    if err:
        return err
    member_id = parse_id(body.get("memberId"))
    if not member_id:
        return error_response(400, "member_not_found", "That member no longer exists.")
    result = await reset_member_password(member_id, client_ip(request.headers))
    if not result["ok"]:
        return error_response(400, "member_not_found", "That member no longer exists.")
    return json_response({"ok": True, "temporaryPassword": result["temporary_password"]})


@router.post("/api/owner/stop")
async def owner_stop(request: Request):
    body = await parse_body(request)
    auth, err = await _guard(request, body, mutation=True)
    if err:
        return err
    session_id = parse_id(body.get("sessionId"))
    if not session_id:
        return error_response(400, "not_found", "That game could not be found.")
    result = await settle_game(session_id, {"by": "owner"}, client_ip(request.headers))
    if result["status"] == "not_found":
        return error_response(400, "not_found", "That game could not be found.")
    if result["status"] == "settled":
        return json_response({"ok": True, "alreadyStopped": False, "billedMinutes": result["bill"]["billedMinutes"], "amountPaise": result["bill"]["amountPaise"]})
    return json_response({"ok": True, "alreadyStopped": True})


@router.get("/api/owner/stats")
async def owner_stats(request: Request):
    auth, err = await _guard(request, {}, mutation=False)
    if err:
        return err
    return json_response(await get_stats())


@router.get("/api/owner/daily-revenue")
async def owner_daily(request: Request):
    auth, err = await _guard(request, {}, mutation=False)
    if err:
        return err
    try:
        days = int(request.query_params.get("days", "7"))
    except ValueError:
        days = 7
    return json_response(await get_daily_revenue(days))


@router.get("/api/owner/bills")
async def owner_bills(request: Request):
    auth, err = await _guard(request, {}, mutation=False)
    if err:
        return err
    page, size = page_params(request, 25)
    return json_response(await list_bills(page=page, page_size=size))


@router.get("/api/owner/bills/{bill_id}")
async def owner_bill(bill_id: int, request: Request):
    from ..services.reports import get_bill

    auth, err = await _guard(request, {}, mutation=False)
    if err:
        return err
    bill = await get_bill(bill_id)
    if not bill:
        return error_response(404, "not_found", "Bill not found.")
    return json_response(bill)


@router.get("/api/owner/topups")
async def owner_topups(request: Request):
    auth, err = await _guard(request, {}, mutation=False)
    if err:
        return err
    page, size = page_params(request, 25)
    return json_response(await list_topups(page=page, page_size=size))


@router.get("/api/owner/members")
async def owner_members(request: Request):
    auth, err = await _guard(request, {}, mutation=False)
    if err:
        return err
    page, size = page_params(request, 25)
    return json_response(await list_members_for_owner(query=request.query_params.get("q", ""), page=page, page_size=size))


@router.get("/api/owner/logs")
async def owner_logs(request: Request):
    auth, err = await _guard(request, {}, mutation=False)
    if err:
        return err
    page, size = page_params(request, 40)
    return json_response(await list_logs(page=page, page_size=size))


# --- settings -----------------------------------------------------------------

def _fmt_short(paise: int) -> str:
    return f"₹{paise // 100}" if paise % 100 == 0 else f"₹{paise // 100}.{paise % 100:02d}"


@router.put("/api/owner/settings")
async def owner_settings(request: Request):
    body = await parse_body(request)
    auth, err = await _guard(request, body, mutation=True)
    if err:
        return err
    current = await get_settings()
    nxt = dict(current)
    ip = client_ip(request.headers)

    def rupees_field(*names):
        for n in names:
            if n in body:
                v = body[n]
                if isinstance(v, str):
                    return parse_rupees_to_paise(v)
                if isinstance(v, int) and not isinstance(v, bool):
                    return v
                return None
        return None

    # Base rate per minute (new field, or legacy hourly).
    if "ratePerMinRupees" in body or "ratePerMinPaise" in body:
        value = body.get("ratePerMinPaise") if isinstance(body.get("ratePerMinPaise"), int) else rupees_field("ratePerMinRupees")
        if value is None or not is_valid_rate_per_min(value):
            return error_response(400, "invalid_rate", f"The per-minute rate must be between {_fmt_short(LIMITS['min_rate_per_min_paise'])} and {_fmt_short(LIMITS['max_rate_per_min_paise'])} per minute.")
        nxt["rate_per_min_paise"] = value
    elif "hourlyRateRupees" in body:
        hourly = rupees_field("hourlyRateRupees")
        if hourly is None:
            return error_response(400, "invalid_rate", "Enter the hourly rate in rupees, for example 200.")
        per_min = (hourly + 30) // 60
        if not is_valid_rate_per_min(per_min):
            return error_response(400, "invalid_rate", "That hourly rate is out of range.")
        nxt["rate_per_min_paise"] = per_min

    if "extraPlayerRatePerMinRupees" in body or "extraPlayerRatePerMinPaise" in body:
        if isinstance(body.get("extraPlayerRatePerMinPaise"), int):
            value = body["extraPlayerRatePerMinPaise"]
        else:
            raw = body.get("extraPlayerRatePerMinRupees")
            value = 0 if raw in ("", None) else rupees_field("extraPlayerRatePerMinRupees")
        if value is None or not is_valid_extra_rate(value):
            return error_response(400, "invalid_extra_rate", "The extra-player charge must be ₹0 or more per minute.")
        nxt["extra_player_rate_per_min_paise"] = value
        if value == 0:
            nxt["extra_player_charge_enabled"] = False

    if "extraPlayerChargeEnabled" in body:
        nxt["extra_player_charge_enabled"] = bool(body["extraPlayerChargeEnabled"])

    for form_name, doc_name in (("basePlayers", "base_players"), ("maxPlayers", "max_players")):
        if form_name in body:
            v = parse_int_field(body, form_name)
            if v is None or v < 1 or v > LIMITS["max_players_cap"]:
                return error_response(400, "invalid_players", "Player counts must be between 1 and 20.")
            nxt[doc_name] = v
    if nxt.get("max_players", 6) < nxt.get("base_players", 2):
        return error_response(400, "invalid_players", "Maximum players cannot be less than base players.")

    if "minBalanceRupees" in body or "minBalancePaise" in body:
        value = body.get("minBalancePaise") if isinstance(body.get("minBalancePaise"), int) else rupees_field("minBalanceRupees")
        if value is None or not is_valid_min_balance(value):
            return error_response(400, "invalid_min_balance", f"The minimum balance must be between ₹0 and {_fmt_short(LIMITS['max_min_balance_paise'])}.")
        nxt["min_balance_paise"] = value

    for form_name, doc_name, lo, hi in (
        ("lightOffDelaySeconds", "light_off_delay_seconds", 0, 3600),
        ("lightManualHoldMinutes", "light_manual_hold_minutes", 0, 1440),
    ):
        if form_name in body:
            v = parse_int_field(body, form_name)
            if v is None or not (lo <= v <= hi):
                return error_response(400, "invalid_light_setting", "Light timing setting is out of range.")
            nxt[doc_name] = v

    changes = []
    labels = {
        "rate_per_min_paise": "Base rate per minute",
        "extra_player_rate_per_min_paise": "Extra-player charge per minute",
        "extra_player_charge_enabled": "Extra-player charge enabled",
        "base_players": "Base players",
        "max_players": "Maximum players",
        "min_balance_paise": "Minimum balance to start",
        "light_off_delay_seconds": "Light off delay (seconds)",
        "light_manual_hold_minutes": "Light manual hold (minutes)",
    }
    for field, label in labels.items():
        if nxt.get(field) != current.get(field):
            changes.append(f"{label}: {current.get(field)} → {nxt.get(field)}")
    if not changes:
        return json_response({"ok": True, "settings": settings_view(current), "changed": False})

    nxt["updated_at"] = now_utc()
    await col("settings").update_one({"_id": "settings"}, {"$set": {k: nxt[k] for k in labels}}, upsert=True)
    await write_log({"actor": "owner", "action": "settings.changed", "message": "Club settings changed — " + "; ".join(changes) + ". Running games keep their locked rates.", "meta": {"changes": changes}, "ip": ip})
    return json_response({"ok": True, "settings": settings_view(nxt), "changed": True})


# --- tables -------------------------------------------------------------------

MAX_TABLES = 40


def _pricing_from_body(body: dict, *, partial: bool, current: dict | None = None):
    """Returns (fields_dict, error_response|None). Rates sent as ''/null clear the override."""
    fields: dict = {}
    current = current or {}

    def rate_field(form_rupees, form_paise, doc_field, validator):
        if form_paise in body or form_rupees in body:
            raw_paise = body.get(form_paise)
            if isinstance(raw_paise, int) and not isinstance(raw_paise, bool):
                value = raw_paise
            else:
                raw = body.get(form_rupees)
                if raw in ("", None, "null"):
                    fields[doc_field] = None
                    return None
                value = parse_rupees_to_paise(raw) if isinstance(raw, str) else None
            if value is None or not validator(value):
                return error_response(400, "invalid_rate", "Enter rates in rupees per minute, for example 5 or 1.50. Leave blank to use the club rate.")
            fields[doc_field] = value
        return None

    err = rate_field("ratePerMinRupees", "ratePerMinPaise", "rate_per_min_paise", is_valid_rate_per_min)
    if err:
        return None, err
    err = rate_field("extraPlayerRatePerMinRupees", "extraPlayerRatePerMinPaise", "extra_player_rate_per_min_paise", is_valid_extra_rate)
    if err:
        return None, err
    if "extraPlayerChargeEnabled" in body:
        v = body["extraPlayerChargeEnabled"]
        fields["extra_player_charge_enabled"] = None if v is None else bool(v)
    for form_name, doc_name in (("basePlayers", "base_players"), ("maxPlayers", "max_players")):
        if form_name in body:
            if body[form_name] in ("", None):
                fields[doc_name] = None
            else:
                v = parse_int_field(body, form_name)
                if v is None or v < 1 or v > LIMITS["max_players_cap"]:
                    return None, error_response(400, "invalid_players", "Player counts must be between 1 and 20.")
                fields[doc_name] = v
    if "lightDeviceId" in body:
        v = body["lightDeviceId"]
        fields["light_device_id"] = clean_text(v, 60) if isinstance(v, str) and v.strip() else None
    if "lightEnabled" in body:
        fields["light_enabled"] = bool(body["lightEnabled"])
    return fields, None


@router.post("/api/owner/tables")
async def create_table_endpoint(request: Request):
    body = await parse_body(request)
    auth, err = await _guard(request, body, mutation=True)
    if err:
        return err
    name = clean_text(body.get("name"), 30)
    if not name or len(name) < 1:
        return error_response(400, "invalid_name", "Give the table a name of 1 to 30 characters.")
    fields, ferr = _pricing_from_body(body, partial=False)
    if ferr:
        return ferr
    count = await col("tables").count_documents({})
    if count >= MAX_TABLES:
        return error_response(400, "too_many_tables", "The club already has the maximum number of tables.")
    if await col("tables").find_one({"name": name}):
        return error_response(400, "name_taken", "Another table already has that name.")
    max_pos = 0
    async for t in col("tables").find({}, {"position": 1}):
        max_pos = max(max_pos, int(t.get("position", 0)))
    doc = {
        "id": await next_id("tables"),
        "name": name,
        "position": max_pos + 1,
        "is_active": True,
        "rate_per_min_paise": fields.get("rate_per_min_paise"),
        "extra_player_rate_per_min_paise": fields.get("extra_player_rate_per_min_paise"),
        "extra_player_charge_enabled": fields.get("extra_player_charge_enabled"),
        "base_players": fields.get("base_players"),
        "max_players": fields.get("max_players"),
        "light_device_id": fields.get("light_device_id"),
        "light_enabled": fields.get("light_enabled", True),
        "light_on": False,
        "light_source": None,
        "light_on_at": None,
        "light_override_until": None,
        "light_pending_off_at": None,
        "created_at": now_utc(),
    }
    try:
        await col("tables").insert_one(doc)
    except Exception:
        return error_response(400, "name_taken", "Another table already has that name.")
    await write_log({"actor": "owner", "action": "table.created", "message": f"Table \"{name}\" added", "ip": client_ip(request.headers)})
    return json_response({"ok": True, "id": doc["id"]})


@router.patch("/api/owner/tables")
async def update_table_endpoint(request: Request):
    body = await parse_body(request)
    auth, err = await _guard(request, body, mutation=True)
    if err:
        return err
    table_id = parse_id(body.get("id"))
    table = await col("tables").find_one({"id": table_id}) if table_id else None
    if not table:
        return error_response(400, "not_found", "That table no longer exists.")
    fields, ferr = _pricing_from_body(body, partial=True, current=table)
    if ferr:
        return ferr
    if "name" in body:
        name = clean_text(body.get("name"), 30)
        if not name:
            return error_response(400, "invalid_name", "Give the table a name of 1 to 30 characters.")
        fields["name"] = name
    if "isActive" in body:
        if body["isActive"] is False and table.get("is_active", True):
            running = await col("sessions").find_one({"table_id": table_id, "status": "running"})
            if running:
                return error_response(400, "table_in_use", "A game is running on that table. Stop it first, then take the table out of service.")
        fields["is_active"] = bool(body["isActive"])

    # Validate merged base/max.
    merged_base = fields.get("base_players", table.get("base_players"))
    merged_max = fields.get("max_players", table.get("max_players"))
    if merged_base is not None and merged_max is not None and merged_max < merged_base:
        return error_response(400, "invalid_players", "Maximum players cannot be less than base players.")

    changes = [k for k, v in fields.items() if table.get(k) != v]
    if not changes:
        return json_response({"ok": True, "id": table_id})
    if "name" in fields and fields["name"] != table["name"]:
        clash = await col("tables").find_one({"name": fields["name"], "id": {"$ne": table_id}})
        if clash:
            return error_response(400, "name_taken", "Another table already has that name.")
    await col("tables").update_one({"id": table_id}, {"$set": fields})
    await write_log({"actor": "owner", "action": "table.updated", "message": f"Table \"{table['name']}\" updated ({', '.join(changes)})", "meta": {"tableId": table_id, "fields": changes}, "ip": client_ip(request.headers)})
    return json_response({"ok": True, "id": table_id})


@router.post("/api/owner/tables/{table_id}/light")
async def toggle_light(table_id: int, request: Request):
    body = await parse_body(request)
    auth, err = await _guard(request, body, mutation=True)
    if err:
        return err
    table = await col("tables").find_one({"id": table_id})
    if not table:
        return error_response(404, "not_found", "That table no longer exists.")
    on = body.get("on")
    if not isinstance(on, bool):
        on = not bool(table.get("light_on"))
    await set_light(table_id, on, reason="manual_toggle", actor="owner", manual_hold=True)
    fresh = await col("tables").find_one({"id": table_id})
    return json_response({"ok": True, "id": table_id, "lightOn": bool(fresh.get("light_on"))})


@router.get("/api/owner/light-events")
async def light_events(request: Request):
    auth, err = await _guard(request, {}, mutation=False)
    if err:
        return err
    query = {}
    tid = parse_id(request.query_params.get("tableId"))
    if tid:
        query["table_id"] = tid
    docs = await col("light_events").find(query).sort("id", -1).to_list(length=200)
    rows = [
        {"id": d["id"], "tableId": d.get("table_id"), "tableName": d.get("table_name"), "deviceId": d.get("device_id"), "on": bool(d.get("on")), "reason": d.get("reason"), "actor": d.get("actor"), "ok": bool(d.get("provider_ok", True)), "detail": d.get("detail"), "createdAt": iso(d.get("created_at"))}
        for d in docs
    ]
    return json_response({"rows": rows})
