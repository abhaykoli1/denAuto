"""Cafe: menu items and orders paid from prepaid member credit."""

from __future__ import annotations

from pymongo import ReturnDocument

from ..db import col
from ..validation import clean_note
from .common import iso, next_id, now_utc, write_log
from .credits import credit_member, deduct_credit, record_refund, record_spend


def item_view(doc: dict) -> dict:
    return {
        "id": doc["id"],
        "name": doc["name"],
        "category": doc.get("category", "Cafe"),
        "description": doc.get("description"),
        "pricePaise": int(doc.get("price_paise", 0)),
        "icon": doc.get("icon"),
        "isAvailable": bool(doc.get("is_available", True)),
        "sortOrder": int(doc.get("sort_order", 0)),
    }


async def list_items(only_available: bool = False):
    query = {"is_available": True} if only_available else {}
    docs = await col("cafe_items").find(query).sort([("sort_order", 1), ("name", 1), ("id", 1)]).to_list(length=500)
    return [item_view(d) for d in docs]


def order_view(doc: dict, member_name: str = "") -> dict:
    return {
        "id": doc["id"],
        "memberId": doc["member_id"],
        "memberName": member_name,
        "items": doc.get("items", []),
        "totalPaise": int(doc.get("total_paise", 0)),
        "status": doc["status"],
        "tableId": doc.get("table_id"),
        "sessionId": doc.get("session_id"),
        "note": doc.get("note"),
        "createdAt": iso(doc.get("created_at")),
        "updatedAt": iso(doc.get("updated_at")),
    }


async def place_order(*, member_id: int, raw_items, table_id=None, session_id=None, note=None, idempotency_key=None, ip=None):
    """raw_items: [{itemId|id, qty}]. Charges prepaid credit atomically."""
    if idempotency_key:
        existing = await col("transactions").find_one({"idempotency_key": idempotency_key})
        if existing and existing.get("cafe_order_id"):
            order = await col("cafe_orders").find_one({"id": existing["cafe_order_id"]})
            if order:
                return {"ok": True, "order": order_view(order), "duplicate": True}

    if not isinstance(raw_items, list) or not raw_items:
        return {"ok": False, "code": "empty_order"}
    lines = []
    total = 0
    for raw in raw_items:
        if not isinstance(raw, dict):
            return {"ok": False, "code": "invalid_item"}
        item_id = raw.get("itemId") or raw.get("item_id") or raw.get("id")
        qty = raw.get("qty", 1)
        if not isinstance(item_id, int) or isinstance(item_id, bool) or not isinstance(qty, int) or qty < 1 or qty > 50:
            return {"ok": False, "code": "invalid_item"}
        item = await col("cafe_items").find_one({"id": item_id})
        if not item or not item.get("is_available", True):
            return {"ok": False, "code": "item_unavailable"}
        line_total = int(item["price_paise"]) * qty
        total += line_total
        lines.append({"itemId": item["id"], "name": item["name"], "pricePaise": int(item["price_paise"]), "qty": qty, "lineTotalPaise": line_total})

    # Resolve table/session defaults from the member's running game.
    running = await col("sessions").find_one({"member_id": member_id, "status": "running"})
    if running:
        session_id = session_id or running["id"]
        table_id = table_id or running["table_id"]

    member = await col("members").find_one({"id": member_id})
    if not member:
        return {"ok": False, "code": "member_not_found"}

    balance_after = await deduct_credit(member_id, total)
    if balance_after is None:
        return {"ok": False, "code": "low_credit", "total_paise": total, "balance_paise": int(member["credit_paise"])}

    now = now_utc()
    doc = {
        "id": await next_id("cafe_orders"),
        "member_id": member_id,
        "items": lines,
        "total_paise": total,
        "status": "placed",
        "table_id": table_id,
        "session_id": session_id,
        "note": clean_note(note) if isinstance(note, str) else None,
        "created_at": now,
        "updated_at": now,
    }
    await col("cafe_orders").insert_one(doc)
    try:
        await record_spend(member_id=member_id, tx_type="cafe_order", amount_paise=total, balance_after=balance_after, cafe_order_id=doc["id"], idempotency_key=idempotency_key)
    except Exception:
        # Idempotency race: refund and report the existing order.
        await credit_member(member_id, total)
        await col("cafe_orders").update_one({"id": doc["id"]}, {"$set": {"status": "cancelled", "updated_at": now_utc()}})
        if idempotency_key:
            existing_tx = await col("transactions").find_one({"idempotency_key": idempotency_key})
            if existing_tx and existing_tx.get("cafe_order_id"):
                existing = await col("cafe_orders").find_one({"id": existing_tx["cafe_order_id"]})
                if existing:
                    return {"ok": True, "order": order_view(existing), "duplicate": True}
        return {"ok": False, "code": "server"}

    table_name = ""
    if table_id:
        table = await col("tables").find_one({"id": table_id})
        table_name = table["name"] if table else ""
    await write_log(
        {
            "actor": "member",
            "action": "cafe.order_placed",
            "member_id": member_id,
            "message": f"{member['name']} ordered cafe ({len(lines)} item type(s), ₹{total // 100}.{total % 100:02d})" + (f" for {table_name}" if table_name else ""),
            "meta": {"orderId": doc["id"], "totalPaise": total, "tableId": table_id, "sessionId": session_id},
            "ip": ip,
        }
    )
    return {"ok": True, "order": order_view(doc), "balance_after_paise": balance_after}


async def list_orders(*, member_id=None, status=None, page: int = 1, page_size: int = 50):
    query = {}
    if member_id:
        query["member_id"] = member_id
    if status:
        query["status"] = status
    docs = await col("cafe_orders").find(query).sort([("created_at", -1), ("id", -1)]).to_list(length=100000)
    members = {m["id"]: m["name"] for m in col("members").find({})} if False else {}
    # (async cursor materialisation above is avoided; fetch names simply)
    name_map = {}
    async for m in col("members").find({}, {"id": 1, "name": 1}):
        name_map[m["id"]] = m["name"]
    rows = [order_view(d, name_map.get(d["member_id"], "")) for d in docs]
    start = (page - 1) * page_size
    return {"rows": rows[start:start + page_size], "page": page, "hasNext": len(rows[start:]) > page_size}


async def update_order_status(order_id: int, status: str, *, ip=None):
    valid = {"placed", "preparing", "served", "cancelled"}
    if status not in valid:
        return {"ok": False, "code": "invalid_status"}
    order = await col("cafe_orders").find_one({"id": order_id})
    if not order:
        return {"ok": False, "code": "not_found"}
    if order["status"] == status:
        return {"ok": True, "order": order_view(order)}
    if order["status"] == "cancelled":
        return {"ok": False, "code": "already_cancelled"}
    if status == "cancelled":
        claimed = await col("cafe_orders").find_one_and_update(
            {"id": order_id, "status": {"$ne": "cancelled"}},
            {"$set": {"status": "cancelled", "updated_at": now_utc()}},
            return_document=ReturnDocument.AFTER,
        )
        if not claimed:
            return {"ok": False, "code": "already_cancelled"}
        balance_after = await credit_member(order["member_id"], int(order["total_paise"]))
        await record_refund(member_id=order["member_id"], tx_type="refund", amount_paise=int(order["total_paise"]), balance_after=balance_after or 0, cafe_order_id=order_id, note="Cafe order cancelled — refund")
        await write_log({"actor": "owner", "action": "cafe.order_cancelled", "member_id": order["member_id"], "message": f"Owner cancelled cafe order #{order_id} and refunded it", "meta": {"orderId": order_id}, "ip": ip})
        member = await col("members").find_one({"id": order["member_id"]})
        return {"ok": True, "order": order_view(claimed, (member or {}).get("name", ""))}
    updated = await col("cafe_orders").find_one_and_update(
        {"id": order_id},
        {"$set": {"status": status, "updated_at": now_utc()}},
        return_document=ReturnDocument.AFTER,
    )
    await write_log({"actor": "owner", "action": "cafe.order_updated", "member_id": order["member_id"], "message": f"Cafe order #{order_id} marked {status}", "meta": {"orderId": order_id, "status": status}, "ip": ip})
    member = await col("members").find_one({"id": order["member_id"]})
    return {"ok": True, "order": order_view(updated, (member or {}).get("name", ""))}
