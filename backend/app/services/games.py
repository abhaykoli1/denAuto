"""Games: start, add/remove players, settle (exactly once), auto-stop sweep.

Exactly-once strategy without multi-document transactions (works the same on
Atlas and on the in-memory fallback):
1. Claim the session with an atomic ``running -> completed`` update. Only one
   caller can win the claim.
2. Deduct with a conditional atomic ``$inc`` guarded by ``credit >= amount``.
   If a concurrent cafe order took credit in between, the amount is reduced
   to the current balance (never below zero, never overdrawn).
3. Write the ledger charge; a partial unique index on (type=charge, session)
   is the backstop.
"""

from __future__ import annotations

from datetime import timezone

from pymongo import ReturnDocument

from ..billing import (
    can_start_game,
    compute_bill,
    effective_rate_per_min,
    required_balance_to_start,
)
from ..db import col
from .common import get_game, get_settings, iso, next_id, now_utc, resolve_pricing, write_log
from .lights import light_off_for_game, light_on_for_game


def _fmt_paise(paise: int) -> str:
    sign = "-" if paise < 0 else ""
    paise = abs(int(paise))
    return f"{sign}₹{paise // 100}.{paise % 100:02d}"


def _minutes_label(minutes: int) -> str:
    h, m = divmod(max(0, minutes), 60)
    if h == 0:
        return f"{m} min"
    return f"{h} h" if m == 0 else f"{h} h {m} min"


def _synced_slots(session: dict, payer_name: str = "") -> list[dict]:
    """Session slots [{member_id, name, joined_at}]; synthesizes the payer (and any
    anonymous players) for legacy/tournament sessions created before slots existed."""
    payer_id = session.get("member_id")
    slots = []
    for s in session.get("slots") or []:
        slots.append(
            {
                "member_id": s.get("member_id"),
                "name": s.get("name") or "",
                "joined_at": s.get("joined_at") or session.get("started_at"),
            }
        )
    if not any(s["member_id"] == payer_id for s in slots):
        slots.insert(0, {"member_id": payer_id, "name": payer_name, "joined_at": session.get("started_at")})
    target = int(session.get("player_count") or len(slots) or 1)
    while len(slots) < target:
        slots.append({"member_id": None, "name": f"Player {len(slots) + 1}", "joined_at": session.get("started_at")})
    return slots


def _slot_view(slot: dict, *, payer_id, viewer_id=None) -> dict:
    return {
        "memberId": slot.get("member_id"),
        "name": slot.get("name") or "",
        "isPayer": slot.get("member_id") == payer_id,
        "isYou": viewer_id is not None and slot.get("member_id") == viewer_id,
        "joinedAt": iso(slot.get("joined_at")),
    }


async def _apply_slots(session: dict, new_slots: list[dict], *, actor: str, ip: str | None = None, message: str | None = None):
    """Persist a new slot list: player_count = len(slots) and a new rate segment from now."""
    pricing = session.get("pricing") or {}
    new_count = len(new_slots)
    rate = (
        effective_rate_per_min(
            base_rate_per_min_paise=int(pricing.get("base_rate_per_min_paise", 0)),
            extra_player_rate_per_min_paise=int(pricing.get("extra_player_rate_per_min_paise", 0)),
            extra_player_charge_enabled=bool(pricing.get("extra_player_charge_enabled", True)),
            base_players=int(pricing.get("base_players", 2)),
            player_count=new_count,
        )
        if session.get("billable", True)
        else 0
    )
    segments = list(session["segments"]) + [{"from_at": now_utc(), "player_count": new_count, "rate_per_min_paise": rate}]
    updated = await col("sessions").find_one_and_update(
        {"id": session["id"], "status": "running"},
        {"$set": {"player_count": new_count, "slots": new_slots, "segments": segments}},
        return_document=ReturnDocument.AFTER,
    )
    if updated and message:
        await write_log(
            {
                "actor": actor,
                "action": "game.players_changed",
                "member_id": session["member_id"],
                "message": message.replace("{rate}", _fmt_paise(rate)),
                "meta": {"sessionId": session["id"], "playerCount": new_count, "ratePerMinPaise": rate},
                "ip": ip,
            }
        )
    return updated


async def _charge_transaction(member_id: int, amount_paise: int, balance_after: int, session_id: int) -> None:
    await col("transactions").insert_one(
        {
            "id": await next_id("transactions"),
            "member_id": member_id,
            "type": "charge",
            "amount_paise": 0 if amount_paise == 0 else -amount_paise,
            "balance_after_paise": balance_after,
            "session_id": session_id,
            "cafe_order_id": None,
            "tournament_id": None,
            "note": None,
            "idempotency_key": None,
            "created_at": now_utc(),
        }
    )


# --- start --------------------------------------------------------------------

async def start_game(*, member_id: int, table_id: int, player_count: int | None = None, ip: str | None = None, kind: str = "game", tournament_id=None, tournament_match_id=None, billable: bool = True, actor_member_id: int | None = None):
    """Returns (ok, code_or_session). code in member_not_found/member_busy/table_busy/table_unavailable/low_credit/invalid_players."""
    await sweep_expired_games()
    member = await col("members").find_one({"id": member_id})
    if not member:
        return (False, "member_not_found")

    running = await col("sessions").find_one(
        {"status": "running", "$or": [{"member_id": member_id}, {"slots.member_id": member_id}]}
    )
    if running:
        if running["table_id"] == table_id and kind == "game":
            return (True, running)  # device double-tap on Start is not an error
        return (False, "member_busy")

    table = await col("tables").find_one({"id": table_id})
    if not table or not table.get("is_active", True):
        return (False, "table_unavailable")

    game = await get_game(table.get("game_id"))
    if game is not None and not game.get("is_active", True):
        return (False, "game_unavailable")
    game_name = game["name"] if game else None

    settings = await get_settings()
    pricing = resolve_pricing(table, settings, game)
    players = int(player_count) if player_count is not None else pricing["base_players"]
    if players < 1 or players > pricing["max_players"]:
        return (False, "invalid_players")
    rate = effective_rate_per_min(
        base_rate_per_min_paise=pricing["base_rate_per_min_paise"],
        extra_player_rate_per_min_paise=pricing["extra_player_rate_per_min_paise"],
        extra_player_charge_enabled=pricing["extra_player_charge_enabled"],
        base_players=pricing["base_players"],
        player_count=players,
    )
    if billable and not can_start_game(int(member["credit_paise"]), int(settings["min_balance_paise"]), rate):
        return (False, {"code": "low_credit", "required_paise": required_balance_to_start(int(settings["min_balance_paise"]), rate)})

    occupied = await col("sessions").find_one({"table_id": table_id, "status": "running"})
    if occupied:
        return (False, "table_busy")

    started = now_utc()
    doc = {
        "id": await next_id("sessions"),
        "member_id": member_id,
        "table_id": table_id,
        "game_id": game["id"] if game else None,
        "game_name": game_name,
        "status": "running",
        "kind": kind,
        "billable": billable,
        "tournament_id": tournament_id,
        "tournament_match_id": tournament_match_id,
        "player_count": players,
        "slots": [{"member_id": member_id, "name": member["name"], "joined_at": started}]
        + [{"member_id": None, "name": f"Player {i}", "joined_at": started} for i in range(2, players + 1)],
        "pricing": pricing,
        "segments": [{"from_at": started, "player_count": players, "rate_per_min_paise": rate if billable else 0}],
        "started_at": started,
        "ended_at": None,
        "billed_minutes": None,
        "amount_paise": None,
        "stop_reason": None,
        "breakdown": None,
    }
    try:
        await col("sessions").insert_one(doc)
    except Exception:
        # Partial unique index raced us.
        existing = await col("sessions").find_one({"table_id": table_id, "status": "running"})
        if existing and existing["member_id"] == member_id and kind == "game":
            return (True, existing)
        return (False, "table_busy")

    await light_on_for_game(table_id, reason="tournament_match_started" if kind == "tournament" else "game_started")
    await write_log(
        {
            "actor": "owner" if actor_member_id is not None and actor_member_id != member_id else "member",
            "action": "game.started",
            "member_id": member_id,
            "message": f"{member['name']} started on {table['name']}{' (' + game_name + ')' if game_name else ''} — {players} player(s) at {_fmt_paise(rate)}/min (lights on)",
            "meta": {"sessionId": doc["id"], "tableId": table_id, "playerCount": players, "ratePerMinPaise": rate},
            "ip": ip,
        }
    )
    return (True, doc)


# --- settle -------------------------------------------------------------------

async def settle_game(session_id: int, trigger: dict, ip: str | None = None):
    """trigger: {by:'member',member_id} | {by:'owner'} | {by:'system'}"""
    peek = await col("sessions").find_one({"id": session_id})
    if not peek:
        return {"status": "not_found"}
    if trigger.get("by") == "member" and trigger.get("member_id") != peek["member_id"]:
        return {"status": "not_found"}

    member = await col("members").find_one({"id": peek["member_id"]})
    session = await col("sessions").find_one({"id": session_id})
    if not member or not session:
        return {"status": "not_found"}
    if session["status"] != "running":
        return {"status": "already_settled", "session_id": session_id}

    bill = compute_bill(
        segments=session["segments"],
        started_at=session["started_at"],
        now=now_utc(),
        credit_paise=int(member["credit_paise"]),
        billable=bool(session.get("billable", True)),
    )
    if trigger.get("by") == "system" and not bill["credit_exhausted"]:
        return {"status": "not_due"}

    reason = "credit_exhausted" if bill["credit_exhausted"] else ("owner" if trigger.get("by") == "owner" else "member" if trigger.get("by") == "member" else "credit_exhausted")
    if session.get("kind") == "tournament" and reason == "member":
        reason = "owner"  # tournament sessions are normally stopped by the desk

    # 1) Claim the session atomically.
    claimed = await col("sessions").find_one_and_update(
        {"id": session_id, "status": "running"},
        {"$set": {"status": "completed", "ended_at": bill["ended_at"], "billed_minutes": bill["billed_minutes"], "amount_paise": bill["amount_paise"], "stop_reason": reason, "breakdown": bill["breakdown"]}},
        return_document=ReturnDocument.AFTER,
    )
    if not claimed:
        return {"status": "already_settled", "session_id": session_id}

    # 2) Deduct atomically, never below zero.
    amount = int(bill["amount_paise"])
    balance_after = int(member["credit_paise"]) - amount
    if amount > 0:
        after = await col("members").find_one_and_update(
            {"id": member["id"], "credit_paise": {"$gte": amount}},
            {"$inc": {"credit_paise": -amount}},
            return_document=ReturnDocument.AFTER,
        )
        if after is None:
            fresh = await col("members").find_one({"id": member["id"]})
            amount = min(amount, int(fresh["credit_paise"]) if fresh else 0)
            balance_after = int(fresh["credit_paise"]) - amount if fresh else 0
            if amount > 0:
                after = await col("members").find_one_and_update(
                    {"id": member["id"], "credit_paise": {"$gte": amount}},
                    {"$inc": {"credit_paise": -amount}},
                    return_document=ReturnDocument.AFTER,
                )
                balance_after = int(after["credit_paise"]) if after else balance_after
            await col("sessions").update_one({"id": session_id}, {"$set": {"amount_paise": amount}})
        else:
            balance_after = int(after["credit_paise"])

    # 3) Ledger charge (exactly once — claim + unique index backstop).
    try:
        await _charge_transaction(member["id"], amount, balance_after, session_id)
    except Exception as exc:
        print(f"[billing] charge ledger for session {session_id} already exists or failed: {exc}")

    table_doc = await col("tables").find_one({"id": peek["table_id"]})
    table_name = table_doc["name"] if table_doc else "a table"
    summary = f"{_minutes_label(bill['billed_minutes'])}, {_fmt_paise(amount)}"
    message = (
        f"Game on {table_name} stopped automatically — {member['name']}'s credit ran out ({summary})"
        if reason == "credit_exhausted"
        else f"Owner stopped {member['name']}'s game on {table_name} ({summary})"
        if reason == "owner"
        else f"{member['name']} stopped the game on {table_name} ({summary})"
    )
    await write_log(
        {
            "actor": "system" if reason == "credit_exhausted" else reason,
            "action": "game.auto_stopped" if reason == "credit_exhausted" else "game.stopped",
            "member_id": member["id"],
            "message": f"{message} (lights off)",
            "meta": {"sessionId": session_id, "tableId": peek["table_id"], "billedMinutes": bill["billed_minutes"], "amountPaise": amount, "balanceAfterPaise": balance_after, "playerCount": claimed.get("player_count")},
            "ip": ip,
        }
    )
    # Lights off — unless another running session somehow shares the table.
    still_running = await col("sessions").find_one({"table_id": peek["table_id"], "status": "running"})
    if not still_running:
        await light_off_for_game(peek["table_id"], reason="game_stopped_credit" if reason == "credit_exhausted" else "game_stopped")

    return {
        "status": "settled",
        "bill": {
            "sessionId": session_id,
            "memberId": member["id"],
            "memberName": member["name"],
            "tableName": table_name,
            "billedMinutes": bill["billed_minutes"],
            "amountPaise": amount,
            "balanceAfterPaise": balance_after,
            "reason": reason,
            "endedAt": iso(bill["ended_at"]),
        },
    }


async def sweep_expired_games() -> int:
    from ..billing import auto_stop_at, compute_bill as _cb  # local to avoid cycles in module layout

    stopped = 0
    now = now_utc()
    running = await col("sessions").find({"status": "running", "billable": {"$ne": False}}).to_list(length=500)
    for game in running:
        member = await col("members").find_one({"id": game["member_id"]})
        if not member:
            continue
        deadline = auto_stop_at(game["segments"], game["started_at"], int(member["credit_paise"]))
        if deadline is None or now < deadline:
            continue
        try:
            result = await settle_game(game["id"], {"by": "system"})
            if result["status"] == "settled":
                stopped += 1
        except Exception as exc:
            print(f"[billing] auto-stop of game #{game['id']} failed: {exc}")
    return stopped


# --- players mid-game ----------------------------------------------------------

async def join_game(*, member_id: int, table_id: int, ip: str | None = None):
    """QR flow: scan a table's QR to take a slot.

    No running game -> starts one (slot 1, timing + lights on). Running game ->
    appends this member as the next slot (up to the game's max players).
    Returns (ok, code_or_dict); dict: {session, status: started|joined|already_joined, slot}.
    """
    await sweep_expired_games()
    member = await col("members").find_one({"id": member_id})
    if not member:
        return (False, "member_not_found")
    table = await col("tables").find_one({"id": table_id})
    if not table or not table.get("is_active", True):
        return (False, "table_unavailable")
    game = await get_game(table.get("game_id"))
    if game is not None and not game.get("is_active", True):
        return (False, "game_unavailable")

    session = await col("sessions").find_one({"table_id": table_id, "status": "running"})
    if not session:
        ok, result = await start_game(member_id=member_id, table_id=table_id, player_count=1, ip=ip)
        if not ok:
            return (False, result)
        return (True, {"session": result, "status": "started", "slot": 1})

    payer = await col("members").find_one({"id": session["member_id"]})
    slots = _synced_slots(session, (payer or {}).get("name", ""))
    for index, slot in enumerate(slots):
        if slot["member_id"] == member_id:
            return (True, {"session": session, "status": "already_joined", "slot": index + 1})

    other = await col("sessions").find_one(
        {"status": "running", "$or": [{"member_id": member_id}, {"slots.member_id": member_id}]}
    )
    if other:
        return (False, "member_busy")

    settings = await get_settings()
    pricing = session.get("pricing") or resolve_pricing(table, settings, game)
    max_players = int(pricing.get("max_players", 6))
    if len(slots) >= max_players:
        return (False, "table_full")
    if session.get("billable", True) and int(member["credit_paise"]) < int(settings["min_balance_paise"]):
        return (False, {"code": "low_credit", "required_paise": int(settings["min_balance_paise"])})

    new_count = len(slots) + 1
    slot = {"member_id": member_id, "name": member["name"], "joined_at": now_utc()}
    rate = (
        effective_rate_per_min(
            base_rate_per_min_paise=int(pricing.get("base_rate_per_min_paise", 0)),
            extra_player_rate_per_min_paise=int(pricing.get("extra_player_rate_per_min_paise", 0)),
            extra_player_charge_enabled=bool(pricing.get("extra_player_charge_enabled", True)),
            base_players=int(pricing.get("base_players", 2)),
            player_count=new_count,
        )
        if session.get("billable", True)
        else 0
    )
    # Atomic append guarded by the slot cap, so simultaneous scans cannot overfill the table.
    updated = await col("sessions").find_one_and_update(
        {"id": session["id"], "status": "running", "player_count": {"$lt": max_players}},
        {
            "$push": {"slots": slot, "segments": {"from_at": now_utc(), "player_count": new_count, "rate_per_min_paise": rate}},
            "$inc": {"player_count": 1},
        },
        return_document=ReturnDocument.AFTER,
    )
    if not updated:
        return (False, "table_full")
    await write_log(
        {
            "actor": "member",
            "action": "game.slot_joined",
            "member_id": member_id,
            "message": f"{member['name']} took slot {new_count} on {table['name']} (QR join) — now {_fmt_paise(rate)}/min",
            "meta": {"sessionId": session["id"], "slot": new_count, "playerCount": new_count, "ratePerMinPaise": rate},
            "ip": ip,
        }
    )
    return (True, {"session": updated, "status": "joined", "slot": new_count})


async def remove_member_slot(session_id: int, *, actor_member_id: int, target_member_id: int, ip: str | None = None):
    """Remove a named member's slot. The payer may remove anyone; a member may remove themselves (leave)."""
    session = await col("sessions").find_one({"id": session_id, "status": "running"})
    if not session:
        return (False, "not_found")
    if target_member_id == session["member_id"]:
        return (False, "cannot_remove_payer")
    if actor_member_id != session["member_id"] and actor_member_id != target_member_id:
        return (False, "not_found")
    payer = await col("members").find_one({"id": session["member_id"]})
    slots = _synced_slots(session, (payer or {}).get("name", ""))
    removed = next((s for s in slots if s["member_id"] == target_member_id), None)
    if not removed:
        return (False, "not_found")
    kept = [s for s in slots if s["member_id"] != target_member_id]
    table = await col("tables").find_one({"id": session["table_id"]})
    updated = await _apply_slots(
        session,
        kept,
        actor="member",
        ip=ip,
        message=f"{removed['name']} left their slot on {(table or {}).get('name', 'a table')} — now {{rate}}/min",
    )
    if not updated:
        return (False, "not_found")
    return (True, updated)


async def leave_game(*, member_id: int, ip: str | None = None):
    """Leave the running game: slot members free their slot; the payer stopping settles the game."""
    session = await col("sessions").find_one(
        {"status": "running", "$or": [{"member_id": member_id}, {"slots.member_id": member_id}]},
        sort=[("id", -1)],
    )
    if not session:
        return (False, "no_game")
    if session["member_id"] == member_id:
        result = await settle_game(session["id"], {"by": "member", "member_id": member_id}, ip)
        return (True, {"status": "stopped", "session_id": session["id"], "result": result})
    ok, result = await remove_member_slot(session["id"], actor_member_id=member_id, target_member_id=member_id, ip=ip)
    if not ok:
        return (False, result)
    return (True, {"status": "left", "session": result})


async def set_player_count(session_id: int, player_count: int, *, by_member_id: int | None = None, by_owner: bool = False, ip: str | None = None):
    """Payer/owner adjusts the count. Named member slots are never dropped here:
    the count only adds/removes anonymous guest slots around them."""
    session = await col("sessions").find_one({"id": session_id})
    if not session or session["status"] != "running":
        return (False, "not_found")
    if by_member_id is not None and session["member_id"] != by_member_id:
        return (False, "not_found")
    pricing = session.get("pricing") or {}
    max_players = int(pricing.get("max_players", 6))
    if player_count < 1 or player_count > max_players:
        return (False, "invalid_players")
    payer = await col("members").find_one({"id": session["member_id"]})
    slots = _synced_slots(session, (payer or {}).get("name", ""))
    named = [s for s in slots if s["member_id"] is not None]
    existing_anon = [s for s in slots if s["member_id"] is None]
    anon_needed = player_count - len(named)
    if anon_needed < 0:
        return (False, "invalid_players")
    if player_count == int(session.get("player_count", 1)) and len(slots) == player_count:
        return (True, session)
    started = session.get("started_at") or now_utc()
    new_slots = list(named)
    for i in range(anon_needed):
        new_slots.append(
            existing_anon[i]
            if i < len(existing_anon)
            else {"member_id": None, "name": f"Player {len(named) + i + 1}", "joined_at": started}
        )
    table = await col("tables").find_one({"id": session["table_id"]})
    updated = await _apply_slots(
        session,
        new_slots,
        actor="owner" if by_owner else "member",
        ip=ip,
        message=f"{(payer or {}).get('name', 'Member')} changed players on {(table or {}).get('name', 'a table')} to {player_count} — now {{rate}}/min",
    )
    if not updated:
        return (False, "not_found")
    return (True, updated)
# --- views --------------------------------------------------------------------

def segment_view(seg: dict) -> dict:
    return {"fromAt": iso(seg["from_at"]), "playerCount": seg["player_count"], "ratePerMinPaise": int(seg["rate_per_min_paise"])}


async def live_game_view(session: dict, member: dict | None, table: dict, settings: dict, game: dict | None = None, viewer_member_id: int | None = None) -> dict:
    from ..billing import auto_stop_at as _auto

    credit = int(member["credit_paise"]) if member else 0
    deadline = _auto(session["segments"], session["started_at"], credit) if session.get("billable", True) else None
    current_rate = session["segments"][-1]["rate_per_min_paise"] if session.get("segments") else 0
    bill_now = compute_bill(segments=session["segments"], started_at=session["started_at"], now=now_utc(), credit_paise=credit, billable=bool(session.get("billable", True)))
    return {
        "sessionId": session["id"],
        "memberId": session["member_id"],
        "memberName": member["name"] if member else "",
        "memberPhone": member["phone"] if member else "",
        "startedAt": iso(session["started_at"]),
        "autoStopAt": iso(deadline),
        "ratePerMinPaise": int(current_rate),
        "hourlyRatePaise": int(current_rate) * 60,
        "creditPaise": credit,
        "billSoFarPaise": int(bill_now["amount_paise"]),
        "playerCount": int(session.get("player_count", 1)),
        "isPayer": viewer_member_id is not None and session["member_id"] == viewer_member_id,
        "slots": [_slot_view(s, payer_id=session["member_id"], viewer_id=viewer_member_id) for s in _synced_slots(session, member["name"] if member else "")],
        "segments": [segment_view(s) for s in session["segments"]],
        "kind": session.get("kind", "game"),
        "tournamentId": session.get("tournament_id"),
        "tournamentMatchId": session.get("tournament_match_id"),
        "gameId": session.get("game_id") or (game or {}).get("id"),
        "gameName": session.get("game_name") or (game or {}).get("name"),
        "pricing": session.get("pricing"),
    }


async def list_tables_with_games(*, owner_view: bool) -> list[dict]:
    settings = await get_settings()
    tables = await col("tables").find({}).sort("position", 1).to_list(length=200)
    out = []
    for table in tables:
        game_doc = await get_game(table.get("game_id"))
        pricing = resolve_pricing(table, settings, game_doc)
        session = await col("sessions").find_one({"table_id": table["id"], "status": "running"})
        game = None
        if session:
            member = await col("members").find_one({"id": session["member_id"]})
            full = await live_game_view(session, member, table, settings, game_doc)
            if owner_view:
                game = full
            else:
                game = {
                    "sessionId": full["sessionId"],
                    "startedAt": full["startedAt"],
                    "autoStopAt": full["autoStopAt"],
                    "ratePerMinPaise": full["ratePerMinPaise"],
                    "playerCount": full["playerCount"],
                    "billSoFarPaise": full["billSoFarPaise"],
                    "segments": full["segments"],
                    "kind": full["kind"],
                    "gameName": full.get("gameName"),
                    "slots": [{"name": s["name"], "isPayer": s["isPayer"]} for s in full.get("slots", [])],
                }
        out.append(
            {
                "id": table["id"],
                "name": table["name"],
                "gameId": (game_doc or {}).get("id"),
                "gameName": (game_doc or {}).get("name"),
                "gameActive": bool((game_doc or {}).get("is_active", True)),
                "gameSortOrder": int((game_doc or {}).get("sort_order", 0)),
                "position": int(table.get("position", 0)),
                "isActive": bool(table.get("is_active", True)),
                "lightOn": bool(table.get("light_on", False)),
                "lightEnabled": bool(table.get("light_enabled", True)),
                "lightDeviceId": table.get("light_device_id"),
                "pricing": pricing,
                "ratePerMinPaise": pricing["base_rate_per_min_paise"],
                "extraPlayerRatePerMinPaise": pricing["extra_player_rate_per_min_paise"],
                "extraPlayerChargeEnabled": pricing["extra_player_charge_enabled"],
                "basePlayers": pricing["base_players"],
                "maxPlayers": pricing["max_players"],
                "ratePerMinOverridePaise": table.get("rate_per_min_paise"),
                "extraRateOverridePaise": table.get("extra_player_rate_per_min_paise"),
                "extraEnabledOverride": table.get("extra_player_charge_enabled"),
                "basePlayersOverride": table.get("base_players"),
                "maxPlayersOverride": table.get("max_players"),
                "game": game,
            }
        )
    return out


async def get_running_game_for_member(member_id: int):
    session = await col("sessions").find_one(
        {"status": "running", "$or": [{"member_id": member_id}, {"slots.member_id": member_id}]},
        sort=[("id", -1)],
    )
    if not session:
        return None
    table = await col("tables").find_one({"id": session["table_id"]})
    settings = await get_settings()
    payer = await col("members").find_one({"id": session["member_id"]})
    game_doc = await get_game((table or {}).get("game_id"))
    view = await live_game_view(session, payer, table or {}, settings, game_doc, viewer_member_id=member_id)
    return {
        "sessionId": session["id"],
        "tableId": session["table_id"],
        "tableName": table["name"] if table else "",
        "gameId": view.get("gameId"),
        "gameName": view.get("gameName"),
        "startedAt": iso(session["started_at"]),
        "startedAtIso": iso(session["started_at"]),
        "autoStopAt": view["autoStopAt"],
        "ratePerMinPaise": view["ratePerMinPaise"],
        "hourlyRatePaise": view["hourlyRatePaise"],
        "playerCount": view["playerCount"],
        "isPayer": view["isPayer"],
        "slots": view["slots"],
        "memberId": session["member_id"],
        "memberName": (payer or {}).get("name", ""),
        "segments": view["segments"],
        "kind": view["kind"],
        "tournamentId": view["tournamentId"],
        "tournamentMatchId": view["tournamentMatchId"],
        "billSoFarPaise": view["billSoFarPaise"],
        "pricing": view["pricing"],
        "lightOn": bool((table or {}).get("light_on", False)),
    }
