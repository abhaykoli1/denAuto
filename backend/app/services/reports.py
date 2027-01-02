"""Read models: stats, bills, top-ups, members, logs (plain queries — no
aggregation features that the in-memory fallback might not support)."""

from __future__ import annotations

import re
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from .. import config
from ..db import col
from .common import aware, get_settings, iso, settings_view


def club_tz():
    try:
        return ZoneInfo(config.CLUB_TIME_ZONE)
    except Exception:
        return ZoneInfo("Asia/Kolkata")


def _day_start(day_date, tz) -> datetime:
    return datetime.combine(day_date, time.min, tzinfo=tz).astimezone(timezone.utc)


def paginate(rows, page: int, page_size: int):
    return {"rows": rows[:page_size], "page": page, "hasNext": len(rows) > page_size}


async def get_stats() -> dict:
    tz = club_tz()
    today_local = datetime.now(tz).date()
    today_start = _day_start(today_local, tz)
    month_start = _day_start(today_local.replace(day=1), tz)

    revenue_today = revenue_month = revenue_total = topups_today = 0
    games_today = 0
    async for tx in col("transactions").find({}):
        created = aware(tx["created_at"])
        if tx["type"] == "charge":
            amount = -int(tx["amount_paise"])
            revenue_total += amount
            if created >= month_start:
                revenue_month += amount
            if created >= today_start:
                revenue_today += amount
                games_today += 1
        elif tx["type"] == "topup" and created >= today_start:
            topups_today += int(tx["amount_paise"])

    cafe_today = 0
    async for order in col("cafe_orders").find({"status": {"$ne": "cancelled"}}):
        if aware(order["created_at"]) >= today_start:
            cafe_today += int(order.get("total_paise", 0))

    member_count = await col("members").count_documents({})
    credit_held = 0
    async for m in col("members").find({}, {"credit_paise": 1}):
        credit_held += int(m.get("credit_paise", 0))

    return {
        "revenueTodayPaise": revenue_today,
        "revenueMonthPaise": revenue_month,
        "revenueTotalPaise": revenue_total,
        "topUpsTodayPaise": topups_today,
        "gamesToday": games_today,
        "memberCount": member_count,
        "creditHeldPaise": credit_held,
        "cafeRevenueTodayPaise": cafe_today,
    }


async def get_daily_revenue(days: int = 7):
    tz = club_tz()
    span = max(1, min(31, days)) - 1
    today = datetime.now(tz).date()
    out = []
    charges = [tx async for tx in col("transactions").find({"type": "charge"})]
    for offset in range(span, -1, -1):
        day = today - timedelta(days=offset)
        start = _day_start(day, tz)
        end = start + timedelta(days=1)
        revenue = sum(-int(tx["amount_paise"]) for tx in charges if start <= aware(tx["created_at"]) < end)
        games = sum(1 for tx in charges if start <= aware(tx["created_at"]) < end)
        out.append({"day": day.isoformat(), "startMs": int(start.timestamp() * 1000), "revenuePaise": revenue, "games": games})
    return out


async def _bill_row(session: dict, members_by_id, tables_by_id, tx_by_session, games_by_id) -> dict:
    member = members_by_id.get(session["member_id"], {})
    table = tables_by_id.get(session["table_id"], {})
    tx = tx_by_session.get(session["id"])
    pricing = session.get("pricing") or {}
    current_rate = session["segments"][-1]["rate_per_min_paise"] if session.get("segments") else 0
    return {
        "id": session["id"],
        "memberId": session["member_id"],
        "memberName": member.get("name", ""),
        "memberPhone": member.get("phone", ""),
        "tableName": table.get("name", ""),
        "gameName": session.get("game_name") or (games_by_id.get(table.get("game_id")) or {}).get("name"),
        "startedAt": iso(session["started_at"]),
        "endedAt": iso(session.get("ended_at") or session["started_at"]),
        "billedMinutes": int(session.get("billed_minutes") or 0),
        "amountPaise": int(session.get("amount_paise") or 0),
        "ratePerMinPaise": int(session["pricing"]["base_rate_per_min_paise"]) if pricing.get("base_rate_per_min_paise") is not None else int(current_rate),
        "effectiveRatePerMinPaise": int(current_rate),
        "ratePaisePerHour": int(current_rate) * 60,
        "playerCount": int(session.get("player_count", 1)),
        "segments": [{"fromAt": iso(s["from_at"]), "playerCount": s["player_count"], "ratePerMinPaise": int(s["rate_per_min_paise"])} for s in session.get("segments", [])],
        "breakdown": session.get("breakdown"),
        "kind": session.get("kind", "game"),
        "stopReason": session.get("stop_reason") or "member",
        "balanceAfterPaise": int(tx["balance_after_paise"]) if tx else None,
    }


async def _maps():
    members_by_id = {m["id"]: m async for m in col("members").find({})}
    tables_by_id = {t["id"]: t async for t in col("tables").find({})}
    games_by_id = {g["id"]: g async for g in col("games").find({})}
    tx_by_session = {}
    async for tx in col("transactions").find({"type": "charge", "session_id": {"$ne": None}}):
        tx_by_session[tx["session_id"]] = tx
    return members_by_id, tables_by_id, tx_by_session, games_by_id


async def list_bills(*, member_id=None, page: int = 1, page_size: int = 20):
    query = {"status": "completed"}
    if member_id:
        query["member_id"] = member_id
    sessions = await col("sessions").find(query).sort([("ended_at", -1), ("id", -1)]).to_list(length=100000)
    members_by_id, tables_by_id, tx_by_session, games_by_id = await _maps()
    rows = [await _bill_row(s, members_by_id, tables_by_id, tx_by_session, games_by_id) for s in sessions]
    start = (page - 1) * page_size
    return paginate(rows[start:], page, page_size)


async def get_bill(session_id: int, member_id=None):
    session = await col("sessions").find_one({"id": session_id, "status": "completed"})
    if not session:
        return None
    if member_id and session["member_id"] != member_id:
        return None
    members_by_id, tables_by_id, tx_by_session, games_by_id = await _maps()
    return await _bill_row(session, members_by_id, tables_by_id, tx_by_session, games_by_id)


async def list_topups(*, member_id=None, page: int = 1, page_size: int = 20):
    query = {"type": "topup"}
    if member_id:
        query["member_id"] = member_id
    txs = await col("transactions").find(query).sort([("created_at", -1), ("id", -1)]).to_list(length=100000)
    members_by_id = {m["id"]: m async for m in col("members").find({})}
    rows = []
    for tx in txs:
        member = members_by_id.get(tx["member_id"], {})
        rows.append(
            {
                "id": tx["id"],
                "memberId": tx["member_id"],
                "memberName": member.get("name", ""),
                "memberPhone": member.get("phone", ""),
                "amountPaise": int(tx["amount_paise"]),
                "balanceAfterPaise": int(tx["balance_after_paise"]),
                "note": tx.get("note"),
                "createdAt": iso(tx["created_at"]),
            }
        )
    start = (page - 1) * page_size
    return paginate(rows[start:], page, page_size)


async def list_members_for_owner(*, query: str = "", page: int = 1, page_size: int = 25):
    search = (query or "").strip()[:60]
    members = await col("members").find({}).sort("name", 1).to_list(length=100000)
    if search:
        pattern = re.compile(re.escape(search), re.IGNORECASE)
        members = [m for m in members if pattern.search(m.get("name", "")) or pattern.search(m.get("phone", ""))]
    rows = []
    for m in members:
        running = await col("sessions").find_one({"member_id": m["id"], "status": "running"})
        playing_on = None
        if running:
            table = await col("tables").find_one({"id": running["table_id"]})
            playing_on = table["name"] if table else None
        rows.append(
            {
                "id": m["id"],
                "name": m["name"],
                "phone": m["phone"],
                "creditPaise": int(m.get("credit_paise", 0)),
                "createdAt": iso(m.get("created_at")),
                "playingOn": playing_on,
            }
        )
    start = (page - 1) * page_size
    return paginate(rows[start:], page, page_size)


async def list_logs(*, page: int = 1, page_size: int = 40):
    logs = await col("logs").find({}).sort("id", -1).to_list(length=100000)
    rows = [
        {"id": entry["id"], "createdAt": iso(entry["created_at"]), "actor": entry["actor"], "action": entry["action"], "message": entry["message"], "ip": entry.get("ip")}
        for entry in logs
    ]
    start = (page - 1) * page_size
    return paginate(rows[start:], page, page_size)


async def get_live_snapshot():
    from .common import now_utc
    from .games import list_tables_with_games, sweep_expired_games

    await sweep_expired_games()
    settings = await get_settings()
    return {
        "serverNow": iso(now_utc()),
        "settings": settings_view(settings),
        "tables": await list_tables_with_games(owner_view=True),
        "stats": await get_stats(),
    }
