"""Prepaid credit: top-ups and generic conditional balance moves."""

from __future__ import annotations

from pymongo import ReturnDocument

from ..billing import check_topup
from ..db import col
from .common import next_id, now_utc, write_log


def _fmt(paise: int) -> str:
    sign = "-" if paise < 0 else ""
    paise = abs(int(paise))
    return f"{sign}₹{paise // 100}.{paise % 100:02d}"


async def _insert_tx(member_id, tx_type, amount_signed, balance_after, *, session_id=None, cafe_order_id=None, tournament_id=None, note=None, idempotency_key=None):
    await col("transactions").insert_one(
        {
            "id": await next_id("transactions"),
            "member_id": member_id,
            "type": tx_type,
            "amount_paise": int(amount_signed),
            "balance_after_paise": int(balance_after),
            "session_id": session_id,
            "cafe_order_id": cafe_order_id,
            "tournament_id": tournament_id,
            "note": note,
            "idempotency_key": idempotency_key,
            "created_at": now_utc(),
        }
    )


async def add_credit(*, member_id: int, amount_paise: int, note=None, idempotency_key=None, ip=None):
    member = await col("members").find_one({"id": member_id})
    if not member:
        return {"ok": False, "code": "member_not_found"}
    if idempotency_key:
        existing = await col("transactions").find_one({"idempotency_key": idempotency_key})
        if existing:
            fresh = await col("members").find_one({"id": member_id})
            return {"ok": True, "balance_after_paise": int(fresh["credit_paise"]), "member_name": fresh["name"], "duplicate": True}

    code, balance_after = check_topup(amount_paise, int(member["credit_paise"]))
    if code != "ok":
        return {"ok": False, "code": code}

    # Conditional atomic increment (guards the balance ceiling under races).
    from ..billing import LIMITS

    after = await col("members").find_one_and_update(
        {"id": member_id, "credit_paise": {"$lte": LIMITS["max_balance_paise"] - amount_paise}},
        {"$inc": {"credit_paise": amount_paise}},
        return_document=ReturnDocument.AFTER,
    )
    if after is None:
        fresh = await col("members").find_one({"id": member_id})
        if not fresh:
            return {"ok": False, "code": "member_not_found"}
        code2, _ = check_topup(amount_paise, int(fresh["credit_paise"]))
        return {"ok": False, "code": code2 if code2 != "ok" else "balance_limit"}

    balance_after = int(after["credit_paise"])
    try:
        await _insert_tx(member_id, "topup", amount_paise, balance_after, note=note, idempotency_key=idempotency_key)
    except Exception:
        # Idempotency key raced in: undo our increment, report duplicate.
        await col("members").update_one({"id": member_id}, {"$inc": {"credit_paise": -amount_paise}})
        fresh = await col("members").find_one({"id": member_id})
        return {"ok": True, "balance_after_paise": int(fresh["credit_paise"]), "member_name": fresh["name"], "duplicate": True}

    await write_log(
        {
            "actor": "owner",
            "action": "credit.added",
            "member_id": member_id,
            "message": f"Owner added {_fmt(amount_paise)} credit to {member['name']} — balance {_fmt(balance_after)}" + (f" ({note})" if note else ""),
            "meta": {"amountPaise": amount_paise, "balanceAfterPaise": balance_after},
            "ip": ip,
        }
    )
    return {"ok": True, "balance_after_paise": balance_after, "member_name": member["name"], "duplicate": False}


async def deduct_credit(member_id: int, amount_paise: int):
    """Atomically deduct if affordable. Returns balance_after or None."""
    if amount_paise <= 0:
        member = await col("members").find_one({"id": member_id})
        return int(member["credit_paise"]) if member else None
    after = await col("members").find_one_and_update(
        {"id": member_id, "credit_paise": {"$gte": amount_paise}},
        {"$inc": {"credit_paise": -amount_paise}},
        return_document=ReturnDocument.AFTER,
    )
    return int(after["credit_paise"]) if after else None


async def credit_member(member_id: int, amount_paise: int):
    after = await col("members").find_one_and_update(
        {"id": member_id},
        {"$inc": {"credit_paise": int(amount_paise)}},
        return_document=ReturnDocument.AFTER,
    )
    return int(after["credit_paise"]) if after else None


async def record_spend(*, member_id, tx_type, amount_paise, balance_after, cafe_order_id=None, tournament_id=None, note=None, idempotency_key=None):
    await _insert_tx(member_id, tx_type, -int(amount_paise), balance_after, cafe_order_id=cafe_order_id, tournament_id=tournament_id, note=note, idempotency_key=idempotency_key)


async def record_refund(*, member_id, tx_type, amount_paise, balance_after, cafe_order_id=None, tournament_id=None, note=None):
    await _insert_tx(member_id, tx_type, int(amount_paise), balance_after, cafe_order_id=cafe_order_id, tournament_id=tournament_id, note=note)
