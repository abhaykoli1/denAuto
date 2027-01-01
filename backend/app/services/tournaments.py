"""Tournaments: registration (entry fee from credit), single-elimination
knockout brackets, round-robin league fixtures with a points table, match
play on tables (lights on/off), advancement and champion payout."""

from __future__ import annotations

import math
from datetime import datetime

from pymongo import ReturnDocument

from ..db import col
from ..validation import clean_note, clean_text
from .common import iso, next_id, now_utc, write_log
from .credits import credit_member, deduct_credit, record_refund, record_spend
from .games import settle_game, start_game
from .lights import light_off_for_game, light_on_for_game


def tournament_view(doc: dict, entry_count: int = 0) -> dict:
    return {
        "id": doc["id"],
        "name": doc["name"],
        "description": doc.get("description"),
        "format": doc.get("format", "knockout"),
        "gameType": doc.get("game_type", "snooker"),
        "entryFeePaise": int(doc.get("entry_fee_paise", 0)),
        "prizePaise": int(doc.get("prize_paise", 0)),
        "maxPlayers": int(doc.get("max_players", 32)),
        "status": doc["status"],
        "scheduledAt": iso(doc.get("scheduled_at")),
        "championMemberId": doc.get("champion_member_id"),
        "prizePaid": bool(doc.get("prize_paid", False)),
        "entryCount": entry_count,
        "createdAt": iso(doc.get("created_at")),
    }


def entry_view(doc: dict, member_name: str = "") -> dict:
    return {
        "id": doc["id"],
        "tournamentId": doc["tournament_id"],
        "memberId": doc["member_id"],
        "memberName": member_name,
        "status": doc["status"],
        "seed": doc.get("seed"),
        "entryFeePaise": int(doc.get("entry_fee_paise", 0)),
        "createdAt": iso(doc.get("created_at")),
    }


def match_view(doc: dict, names: dict[int, str]) -> dict:
    def label(mid, fallback):
        if mid:
            return names.get(mid, fallback or f"Player {mid}")
        return fallback or "TBD"

    return {
        "id": doc["id"],
        "tournamentId": doc["tournament_id"],
        "round": doc.get("round"),
        "roundName": doc.get("round_name"),
        "matchNo": doc.get("match_no"),
        "player1Id": doc.get("player1_id"),
        "player2Id": doc.get("player2_id"),
        "player1Label": label(doc.get("player1_id"), doc.get("player1_label")),
        "player2Label": label(doc.get("player2_id"), doc.get("player2_label")),
        "winnerId": doc.get("winner_id"),
        "score1": doc.get("score1"),
        "score2": doc.get("score2"),
        "tableId": doc.get("table_id"),
        "sessionId": doc.get("session_id"),
        "status": doc["status"],
        "startedAt": iso(doc.get("started_at")),
        "endedAt": iso(doc.get("ended_at")),
    }


async def _member_names() -> dict[int, str]:
    return {m["id"]: m["name"] async for m in col("members").find({}, {"id": 1, "name": 1})}


async def create_tournament(payload: dict, *, ip=None):
    name = clean_text(payload.get("name"), 80)
    fee = payload.get("entry_fee_paise", 0)
    prize = payload.get("prize_paise", 0)
    max_players = payload.get("max_players", 32)
    fmt = payload.get("format", "knockout")
    if not name or fmt not in ("knockout", "league"):
        return {"ok": False, "code": "invalid"}
    if not isinstance(fee, int) or fee < 0 or not isinstance(prize, int) or prize < 0 or not isinstance(max_players, int) or not (2 <= max_players <= 128):
        return {"ok": False, "code": "invalid"}
    scheduled = payload.get("scheduled_at")
    if isinstance(scheduled, str) and scheduled:
        try:
            scheduled_dt = datetime.fromisoformat(scheduled.replace("Z", "+00:00"))
        except ValueError:
            return {"ok": False, "code": "invalid"}
    elif isinstance(scheduled, datetime):
        scheduled_dt = scheduled
    else:
        scheduled_dt = None
    doc = {
        "id": await next_id("tournaments"),
        "name": name,
        "description": clean_note(payload.get("description"), 500) if isinstance(payload.get("description"), str) else None,
        "format": fmt,
        "game_type": clean_text(payload.get("game_type"), 30) or "snooker",
        "entry_fee_paise": fee,
        "prize_paise": prize,
        "max_players": max_players,
        "status": "open",
        "scheduled_at": scheduled_dt,
        "champion_member_id": None,
        "prize_paid": False,
        "created_at": now_utc(),
        "updated_at": now_utc(),
    }
    await col("tournaments").insert_one(doc)
    await write_log({"actor": "owner", "action": "tournament.created", "message": f"Tournament \"{name}\" created ({fmt}, entry ₹{fee // 100})", "meta": {"tournamentId": doc["id"]}, "ip": ip})
    return {"ok": True, "tournament": tournament_view(doc)}


async def get_tournament(tournament_id: int):
    doc = await col("tournaments").find_one({"id": tournament_id})
    if not doc:
        return None
    entries = await col("tournament_entries").find({"tournament_id": tournament_id}).sort("seed", 1).to_list(length=500)
    matches = await col("tournament_matches").find({"tournament_id": tournament_id}).sort([("round", 1), ("match_no", 1), ("id", 1)]).to_list(length=2000)
    names = await _member_names()
    entry_views = [entry_view(e, names.get(e["member_id"], "")) for e in entries]
    match_views = [match_view(m, names) for m in matches]
    standings = []
    if doc.get("format") == "league":
        points: dict[int, dict] = {}
        for e in entries:
            if e["status"] == "registered":
                points[e["member_id"]] = {"memberId": e["member_id"], "memberName": names.get(e["member_id"], ""), "played": 0, "won": 0, "lost": 0, "points": 0}
        for m in matches:
            if m["status"] != "completed" or not m.get("winner_id"):
                continue
            for pid in (m.get("player1_id"), m.get("player2_id")):
                if pid in points:
                    points[pid]["played"] += 1
            loser = m["player2_id"] if m["winner_id"] == m.get("player1_id") else m.get("player1_id")
            if m["winner_id"] in points:
                points[m["winner_id"]]["won"] += 1
                points[m["winner_id"]]["points"] += 3
            if loser in points:
                points[loser]["lost"] += 1
        standings = sorted(points.values(), key=lambda r: (-r["points"], -r["won"], r["memberName"]))
    registered = sum(1 for e in entries if e["status"] == "registered")
    return {
        "tournament": tournament_view(doc, registered),
        "entries": entry_views,
        "matches": match_views,
        "standings": standings,
    }


async def list_tournaments():
    docs = await col("tournaments").find({}).sort([("created_at", -1), ("id", -1)]).to_list(length=500)
    out = []
    for doc in docs:
        count = await col("tournament_entries").count_documents({"tournament_id": doc["id"], "status": "registered"})
        out.append(tournament_view(doc, count))
    return out


async def register_member(tournament_id: int, member_id: int, *, ip=None):
    tournament = await col("tournaments").find_one({"id": tournament_id})
    if not tournament:
        return {"ok": False, "code": "not_found"}
    if tournament["status"] != "open":
        return {"ok": False, "code": "registration_closed"}
    member = await col("members").find_one({"id": member_id})
    if not member:
        return {"ok": False, "code": "member_not_found"}
    existing = await col("tournament_entries").find_one({"tournament_id": tournament_id, "member_id": member_id, "status": "registered"})
    if existing:
        return {"ok": True, "entry": entry_view(existing), "duplicate": True}
    count = await col("tournament_entries").count_documents({"tournament_id": tournament_id, "status": "registered"})
    if count >= int(tournament["max_players"]):
        return {"ok": False, "code": "tournament_full"}
    fee = int(tournament.get("entry_fee_paise", 0))
    balance_after = None
    if fee > 0:
        balance_after = await deduct_credit(member_id, fee)
        if balance_after is None:
            return {"ok": False, "code": "low_credit"}
    seed = count + 1
    doc = {
        "id": await next_id("tournament_entries"),
        "tournament_id": tournament_id,
        "member_id": member_id,
        "status": "registered",
        "seed": seed,
        "entry_fee_paise": fee,
        "transaction_id": None,
        "created_at": now_utc(),
    }
    try:
        await col("tournament_entries").insert_one(doc)
    except Exception:
        if fee > 0:
            await credit_member(member_id, fee)
        existing = await col("tournament_entries").find_one({"tournament_id": tournament_id, "member_id": member_id, "status": "registered"})
        if existing:
            return {"ok": True, "entry": entry_view(existing), "duplicate": True}
        return {"ok": False, "code": "already_registered"}
    if fee > 0:
        await record_spend(member_id=member_id, tx_type="tournament_entry", amount_paise=fee, balance_after=balance_after, tournament_id=tournament_id, note=f"Entry: {tournament['name']}")
    await write_log({"actor": "member", "action": "tournament.registered", "member_id": member_id, "message": f"{member['name']} entered \"{tournament['name']}\"" + (f" (entry ₹{fee // 100}.{fee % 100:02d})" if fee else ""), "meta": {"tournamentId": tournament_id, "entryId": doc["id"]}, "ip": ip})
    return {"ok": True, "entry": entry_view(doc, member["name"])}


async def withdraw_member(tournament_id: int, member_id: int, *, ip=None):
    tournament = await col("tournaments").find_one({"id": tournament_id})
    if not tournament or tournament["status"] != "open":
        return {"ok": False, "code": "registration_closed" if tournament else "not_found"}
    claimed = await col("tournament_entries").find_one_and_update(
        {"tournament_id": tournament_id, "member_id": member_id, "status": "registered"},
        {"$set": {"status": "withdrawn"}},
        return_document=ReturnDocument.AFTER,
    )
    if not claimed:
        return {"ok": False, "code": "not_registered"}
    fee = int(claimed.get("entry_fee_paise", 0))
    if fee > 0:
        balance_after = await credit_member(member_id, fee)
        await record_refund(member_id=member_id, tx_type="refund", amount_paise=fee, balance_after=balance_after or 0, tournament_id=tournament_id, note=f"Entry refund: {tournament['name']}")
    member = await col("members").find_one({"id": member_id})
    await write_log({"actor": "member", "action": "tournament.withdrawn", "member_id": member_id, "message": f"{(member or {}).get('name', 'Member')} withdrew from \"{tournament['name']}\"", "meta": {"tournamentId": tournament_id}, "ip": ip})
    return {"ok": True}


async def set_tournament_status(tournament_id: int, status: str, *, ip=None):
    valid = {"open", "running", "completed", "cancelled", "draft"}
    if status not in valid:
        return {"ok": False, "code": "invalid_status"}
    tournament = await col("tournaments").find_one({"id": tournament_id})
    if not tournament:
        return {"ok": False, "code": "not_found"}
    if status == "cancelled" and tournament["status"] != "cancelled":
        # Refund every entry fee.
        entries = await col("tournament_entries").find({"tournament_id": tournament_id, "status": "registered"}).to_list(length=500)
        for entry in entries:
            await col("tournament_entries").update_one({"id": entry["id"]}, {"$set": {"status": "withdrawn"}})
            fee = int(entry.get("entry_fee_paise", 0))
            if fee > 0:
                balance_after = await credit_member(entry["member_id"], fee)
                await record_refund(member_id=entry["member_id"], tx_type="refund", amount_paise=fee, balance_after=balance_after or 0, tournament_id=tournament_id, note=f"Tournament cancelled refund: {tournament['name']}")
        # Stop any running match sessions (lights off via settle).
        running_sessions = await col("sessions").find({"tournament_id": tournament_id, "status": "running"}).to_list(length=100)
        for s in running_sessions:
            await settle_game(s["id"], {"by": "owner"}, ip)
    updated = await col("tournaments").find_one_and_update({"id": tournament_id}, {"$set": {"status": status, "updated_at": now_utc()}}, return_document=ReturnDocument.AFTER)
    await write_log({"actor": "owner", "action": "tournament.status_changed", "message": f"Tournament \"{tournament['name']}\" is now {status}", "meta": {"tournamentId": tournament_id, "status": status}, "ip": ip})
    return {"ok": True, "tournament": tournament_view(updated)}


def _round_name(round_no: int, total_rounds: int) -> str:
    remaining = total_rounds - round_no + 1
    if remaining == 1:
        return "Final"
    if remaining == 2:
        return "Semi-final"
    if remaining == 3:
        return "Quarter-final"
    return f"Round {round_no}"


async def generate_bracket(tournament_id: int, *, ip=None):
    tournament = await col("tournaments").find_one({"id": tournament_id})
    if not tournament:
        return {"ok": False, "code": "not_found"}
    if tournament.get("format") != "knockout":
        return {"ok": False, "code": "wrong_format"}
    if await col("tournament_matches").count_documents({"tournament_id": tournament_id}) > 0:
        return {"ok": False, "code": "already_generated"}
    entries = await col("tournament_entries").find({"tournament_id": tournament_id, "status": "registered"}).sort("seed", 1).to_list(length=500)
    if len(entries) < 2:
        return {"ok": False, "code": "not_enough_players"}

    size = 1
    while size < len(entries):
        size *= 2
    total_rounds = int(math.log2(size))
    # Standard seeding order for a power-of-two bracket.
    def seed_order(n: int):
        if n == 1:
            return [1]
        prev = seed_order(n // 2)
        out = []
        for s in prev:
            out += [s, n + 1 - s]
        return out

    order = seed_order(size)
    seeded_ids = []
    by_seed = {e["seed"]: e["member_id"] for e in entries}
    for s in order:
        seeded_ids.append(by_seed.get(s))

    # Create all rounds; link winners forward.
    next_match_for: dict[tuple[int, int], int] = {}
    created: dict[tuple[int, int], dict] = {}
    for round_no in range(1, total_rounds + 1):
        match_count = size // (2**round_no)
        for match_no in range(1, match_count + 1):
            doc = {
                "id": await next_id("tournament_matches"),
                "tournament_id": tournament_id,
                "round": round_no,
                "round_name": _round_name(round_no, total_rounds),
                "match_no": match_no,
                "player1_id": None,
                "player2_id": None,
                "player1_label": None,
                "player2_label": None,
                "winner_id": None,
                "score1": None,
                "score2": None,
                "table_id": None,
                "session_id": None,
                "status": "pending",
                "next_match_id": None,
                "next_slot": None,
                "started_at": None,
                "ended_at": None,
                "created_at": now_utc(),
            }
            if round_no == 1:
                doc["player1_id"] = seeded_ids[(match_no - 1) * 2]
                doc["player2_id"] = seeded_ids[(match_no - 1) * 2 + 1]
                if doc["player1_id"] and not doc["player2_id"]:
                    doc["player1_label"] = "Bye"
                elif doc["player2_id"] and not doc["player1_id"]:
                    doc["player2_label"] = "Bye"
            await col("tournament_matches").insert_one(doc)
            created[(round_no, match_no)] = doc
    for round_no in range(1, total_rounds):
        for match_no in range(1, (size // (2**round_no)) + 1):
            nxt = created[(round_no + 1, (match_no + 1) // 2)]
            slot = 1 if match_no % 2 == 1 else 2
            await col("tournament_matches").update_one({"id": created[(round_no, match_no)]["id"]}, {"$set": {"next_match_id": nxt["id"], "next_slot": slot}})
            created[(round_no, match_no)]["next_match_id"] = nxt["id"]
            created[(round_no, match_no)]["next_slot"] = slot

    # Auto-advance byes.
    for (round_no, _), doc in created.items():
        if round_no == 1 and ((doc["player1_id"] and not doc["player2_id"]) or (doc["player2_id"] and not doc["player1_id"])):
            winner = doc["player1_id"] or doc["player2_id"]
            await _finish_match_internal(doc["id"], winner, None, None, advance_only=True)

    await col("tournaments").update_one({"id": tournament_id}, {"$set": {"status": "running", "updated_at": now_utc()}})
    await write_log({"actor": "owner", "action": "tournament.bracket_generated", "message": f"Bracket generated for \"{tournament['name']}\" ({len(entries)} players)", "meta": {"tournamentId": tournament_id}, "ip": ip})
    detail = await get_tournament(tournament_id)
    return {"ok": True, "detail": detail}


async def generate_league_fixtures(tournament_id: int, *, ip=None):
    tournament = await col("tournaments").find_one({"id": tournament_id})
    if not tournament:
        return {"ok": False, "code": "not_found"}
    if tournament.get("format") != "league":
        return {"ok": False, "code": "wrong_format"}
    if await col("tournament_matches").count_documents({"tournament_id": tournament_id}) > 0:
        return {"ok": False, "code": "already_generated"}
    entries = await col("tournament_entries").find({"tournament_id": tournament_id, "status": "registered"}).sort("seed", 1).to_list(length=500)
    if len(entries) < 2:
        return {"ok": False, "code": "not_enough_players"}
    ids = [e["member_id"] for e in entries]
    match_no = 0
    for i in range(len(ids)):
        for j in range(i + 1, len(ids)):
            match_no += 1
            await col("tournament_matches").insert_one(
                {
                    "id": await next_id("tournament_matches"),
                    "tournament_id": tournament_id,
                    "round": 1,
                    "round_name": "League",
                    "match_no": match_no,
                    "player1_id": ids[i],
                    "player2_id": ids[j],
                    "player1_label": None,
                    "player2_label": None,
                    "winner_id": None,
                    "score1": None,
                    "score2": None,
                    "table_id": None,
                    "session_id": None,
                    "status": "pending",
                    "next_match_id": None,
                    "next_slot": None,
                    "started_at": None,
                    "ended_at": None,
                    "created_at": now_utc(),
                }
            )
    await col("tournaments").update_one({"id": tournament_id}, {"$set": {"status": "running", "updated_at": now_utc()}})
    await write_log({"actor": "owner", "action": "tournament.fixtures_generated", "message": f"League fixtures generated for \"{tournament['name']}\" ({match_no} matches)", "meta": {"tournamentId": tournament_id}, "ip": ip})
    return {"ok": True, "detail": await get_tournament(tournament_id)}


async def start_match(match_id: int, table_id: int, *, ip=None):
    match = await col("tournament_matches").find_one({"id": match_id})
    if not match:
        return {"ok": False, "code": "not_found"}
    if match["status"] == "running":
        return {"ok": True, "match": match_view(match, await _member_names())}
    if match["status"] == "completed":
        return {"ok": False, "code": "already_completed"}
    if not match.get("player1_id") or not match.get("player2_id"):
        return {"ok": False, "code": "players_not_ready"}
    tournament = await col("tournaments").find_one({"id": match["tournament_id"]})
    charge = bool(tournament and tournament.get("charge_per_minute"))
    member_id = match["player1_id"]
    ok, result = await start_game(
        member_id=member_id,
        table_id=table_id,
        player_count=2,
        ip=ip,
        kind="tournament",
        tournament_id=match["tournament_id"],
        tournament_match_id=match_id,
        billable=charge,
        actor_member_id=member_id,  # desk-started; log actor stays member-ish, lights handled in start_game
    )
    if not ok:
        return {"ok": False, "code": result["code"] if isinstance(result, dict) else result}
    session = result
    # If player1 was busy elsewhere the session above is for player1; player2 need not hold credit.
    await col("tournament_matches").update_one({"id": match_id}, {"$set": {"status": "running", "table_id": table_id, "session_id": session["id"], "started_at": now_utc()}})
    if table_id:
        await light_on_for_game(table_id, reason="tournament_match_started")
    match = await col("tournament_matches").find_one({"id": match_id})
    await write_log({"actor": "owner", "action": "tournament.match_started", "message": f"Match #{match_id} started on table {table_id} (lights on)", "meta": {"matchId": match_id, "tableId": table_id}, "ip": ip})
    return {"ok": True, "match": match_view(match, await _member_names())}


async def _finish_match_internal(match_id: int, winner_id: int, score1, score2, *, advance_only: bool = False):
    match = await col("tournament_matches").find_one({"id": match_id})
    if not match:
        return {"ok": False, "code": "not_found"}
    update = {"winner_id": winner_id, "status": "completed", "ended_at": now_utc()}
    if score1 is not None:
        update["score1"] = score1
    if score2 is not None:
        update["score2"] = score2
    await col("tournament_matches").update_one({"id": match_id}, {"$set": update})
    # Advance in knockout.
    if match.get("next_match_id") and match.get("next_slot"):
        field = "player1_id" if match["next_slot"] == 1 else "player2_id"
        await col("tournament_matches").update_one({"id": match["next_match_id"]}, {"$set": {field: winner_id}})
    else:
        tournament = await col("tournaments").find_one({"id": match["tournament_id"]})
        if tournament and tournament.get("format") == "knockout":
            await col("tournaments").update_one({"id": tournament["id"]}, {"$set": {"status": "completed", "champion_member_id": winner_id, "updated_at": now_utc()}})
    return {"ok": True}


async def finish_match(match_id: int, winner_id: int, score1=None, score2=None, *, ip=None):
    match = await col("tournament_matches").find_one({"id": match_id})
    if not match:
        return {"ok": False, "code": "not_found"}
    if match["status"] == "completed":
        return {"ok": False, "code": "already_completed"}
    if winner_id not in (match.get("player1_id"), match.get("player2_id")):
        return {"ok": False, "code": "invalid_winner"}
    # Stop the table session first (lights off), then record the result.
    if match.get("session_id"):
        await settle_game(match["session_id"], {"by": "owner"}, ip)
    elif match.get("table_id"):
        await light_off_for_game(match["table_id"], reason="tournament_match_finished")
    await _finish_match_internal(match_id, winner_id, score1, score2)
    names = await _member_names()
    await write_log({"actor": "owner", "action": "tournament.match_finished", "message": f"Match #{match_id} finished — winner {names.get(winner_id, winner_id)} (lights off)", "meta": {"matchId": match_id, "winnerId": winner_id}, "ip": ip})
    updated = await col("tournament_matches").find_one({"id": match_id})
    return {"ok": True, "match": match_view(updated, names)}


async def assign_table(match_id: int, table_id, *, ip=None):
    match = await col("tournament_matches").find_one({"id": match_id})
    if not match:
        return {"ok": False, "code": "not_found"}
    if match["status"] == "completed":
        return {"ok": False, "code": "already_completed"}
    await col("tournament_matches").update_one({"id": match_id}, {"$set": {"table_id": table_id}})
    return {"ok": True}


async def payout_prize(tournament_id: int, *, ip=None):
    tournament = await col("tournaments").find_one({"id": tournament_id})
    if not tournament:
        return {"ok": False, "code": "not_found"}
    if tournament.get("prize_paid"):
        return {"ok": True, "duplicate": True}
    champion = tournament.get("champion_member_id")
    prize = int(tournament.get("prize_paise", 0))
    if not champion or prize <= 0:
        return {"ok": False, "code": "no_prize"}
    claimed = await col("tournaments").find_one_and_update({"id": tournament_id, "prize_paid": {"$ne": True}}, {"$set": {"prize_paid": True}}, return_document=ReturnDocument.AFTER)
    if not claimed:
        return {"ok": True, "duplicate": True}
    balance_after = await credit_member(champion, prize)
    from .credits import _insert_tx

    await _insert_tx(champion, "prize", prize, balance_after or 0, tournament_id=tournament_id, note=f"Prize: {tournament['name']}")
    member = await col("members").find_one({"id": champion})
    await write_log({"actor": "owner", "action": "tournament.prize_paid", "member_id": champion, "message": f"Prize ₹{prize // 100}.{prize % 100:02d} paid to {(member or {}).get('name', 'champion')} for \"{tournament['name']}\"", "meta": {"tournamentId": tournament_id}, "ip": ip})
    return {"ok": True}
