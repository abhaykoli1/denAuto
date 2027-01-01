"""Cafe endpoints (member ordering + owner menu/orders)."""

from __future__ import annotations

from fastapi import APIRouter, Request

from ..db import col
from ..services.cafe import item_view, list_items, list_orders, place_order, update_order_status
from ..services.common import next_id, now_utc, write_log
from ..validation import clean_text, client_ip, parse_rupees_to_paise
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

router = APIRouter(tags=["cafe"])


@router.get("/api/cafe/items")
async def cafe_items(request: Request):
    only_available = request.query_params.get("available") in ("1", "true")
    return json_response(await list_items(only_available=only_available))


@router.get("/api/owner/cafe/items")
async def owner_cafe_items(request: Request):
    if not await get_owner_auth(request):
        return error_response(401, "unauthorized", "Please log in again.")
    return json_response(await list_items(only_available=False))


def _validate_item(body: dict, *, partial: bool, current: dict | None = None):
    fields = {}
    if not partial or "name" in body:
        name = clean_text(body.get("name"), 60)
        if not name:
            return None, error_response(400, "invalid_name", "Give the item a name.")
        fields["name"] = name
    if not partial or "pricePaise" in body or "priceRupees" in body:
        if isinstance(body.get("pricePaise"), int):
            price = body["pricePaise"]
        elif isinstance(body.get("priceRupees"), str):
            price = parse_rupees_to_paise(body["priceRupees"])
        else:
            price = None
        if price is None or price < 0 or price > 10_000_000:
            return None, error_response(400, "invalid_price", "Enter a price in rupees, for example 80 or 120.50.")
        fields["price_paise"] = price
    if "category" in body:
        fields["category"] = clean_text(body.get("category"), 40) or "Cafe"
    if "description" in body:
        fields["description"] = clean_text(body.get("description"), 200) or None
    if "icon" in body:
        v = body.get("icon")
        fields["icon"] = v.strip()[:8] if isinstance(v, str) and v.strip() else None
    if "isAvailable" in body:
        fields["is_available"] = bool(body["isAvailable"])
    if "sortOrder" in body:
        v = parse_int_field(body, "sortOrder")
        fields["sort_order"] = v if v is not None else 0
    return fields, None


@router.post("/api/owner/cafe/items")
async def create_item(request: Request):
    body = await parse_body(request)
    auth = await get_owner_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.")
    if not csrf_ok(request, body, auth["binding"]):
        return error_response(403, "csrf", "Security check failed.")
    fields, err = _validate_item(body, partial=False)
    if err:
        return err
    fields.setdefault("category", "Cafe")
    fields.setdefault("is_available", True)
    fields.setdefault("sort_order", 0)
    fields["id"] = await next_id("cafe_items")
    fields["created_at"] = now_utc()
    await col("cafe_items").insert_one(fields)
    await write_log({"actor": "owner", "action": "cafe.item_created", "message": f"Cafe item \"{fields['name']}\" added", "ip": client_ip(request.headers)})
    return json_response({"ok": True, "item": item_view(fields)})


@router.patch("/api/owner/cafe/items/{item_id}")
async def update_item(item_id: int, request: Request):
    body = await parse_body(request)
    auth = await get_owner_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.")
    if not csrf_ok(request, body, auth["binding"]):
        return error_response(403, "csrf", "Security check failed.")
    current = await col("cafe_items").find_one({"id": item_id})
    if not current:
        return error_response(404, "not_found", "That cafe item no longer exists.")
    fields, err = _validate_item(body, partial=True, current=current)
    if err:
        return err
    if fields:
        await col("cafe_items").update_one({"id": item_id}, {"$set": fields})
    fresh = await col("cafe_items").find_one({"id": item_id})
    return json_response({"ok": True, "item": item_view(fresh)})


@router.delete("/api/owner/cafe/items/{item_id}")
async def delete_item(item_id: int, request: Request):
    auth = await get_owner_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.")
    # DELETE carries no body; CSRF via header still applies.
    if not csrf_ok(request, {}, auth["binding"]):
        return error_response(403, "csrf", "Security check failed.")
    current = await col("cafe_items").find_one({"id": item_id})
    if not current:
        return error_response(404, "not_found", "That cafe item no longer exists.")
    await col("cafe_items").update_one({"id": item_id}, {"$set": {"is_available": False}})
    await write_log({"actor": "owner", "action": "cafe.item_removed", "message": f"Cafe item \"{current['name']}\" removed from the menu", "ip": client_ip(request.headers)})
    return json_response({"ok": True})


@router.post("/api/cafe/orders")
async def create_order(request: Request):
    body = await parse_body(request)
    as_json = is_json_request(request)
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.") if as_json else see_other("/members/login")
    if not csrf_ok(request, body, auth["binding"]):
        return error_response(403, "csrf", "Security check failed. Please try again.") if as_json else see_other("/members/cafe?e=csrf")

    items = body.get("items")
    # Form fallback: item_<id>=qty fields from a no-JS form.
    if items is None:
        items = []
        for key, value in body.items():
            if key.startswith("item_"):
                try:
                    items.append({"itemId": int(key[5:]), "qty": int(value)})
                except (ValueError, TypeError):
                    pass
    table_id = parse_int_field(body, "tableId")
    session_id = parse_int_field(body, "sessionId")
    key = body.get("idempotencyKey") or body.get("requestId")
    from ..validation import valid_idempotency_key

    result = await place_order(
        member_id=auth["member"]["id"],
        raw_items=items,
        table_id=table_id,
        session_id=session_id,
        note=body.get("note") if isinstance(body.get("note"), str) else None,
        idempotency_key=key if valid_idempotency_key(key) else None,
        ip=client_ip(request.headers),
    )
    if not result["ok"]:
        code = result["code"]
        messages = {
            "empty_order": "Pick at least one item.",
            "invalid_item": "Some items could not be read. Please try again.",
            "item_unavailable": "One of those items is no longer available.",
            "low_credit": "You do not have enough credit for this order.",
            "member_not_found": "That member no longer exists.",
        }
        return error_response(400, code, messages.get(code, "Could not place the order.")) if as_json else see_other(f"/members/cafe?e={code}")
    if as_json:
        return json_response({"ok": True, "order": result["order"], "balanceAfterPaise": result.get("balance_after_paise"), "duplicate": result.get("duplicate", False)})
    return see_other("/members/cafe?ok=order_placed")


@router.get("/api/cafe/orders/mine")
async def my_orders(request: Request):
    auth = await get_member_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.")
    page, size = page_params(request, 20)
    return json_response(await list_orders(member_id=auth["member"]["id"], page=page, page_size=size))


@router.get("/api/owner/cafe/orders")
async def owner_orders(request: Request):
    if not await get_owner_auth(request):
        return error_response(401, "unauthorized", "Please log in again.")
    page, size = page_params(request, 50)
    status = request.query_params.get("status") or None
    return json_response(await list_orders(status=status, page=page, page_size=size))


@router.patch("/api/owner/cafe/orders/{order_id}")
async def owner_update_order(order_id: int, request: Request):
    body = await parse_body(request)
    auth = await get_owner_auth(request)
    if not auth:
        return error_response(401, "unauthorized", "Please log in again.")
    if not csrf_ok(request, body, auth["binding"]):
        return error_response(403, "csrf", "Security check failed.")
    status = body.get("status")
    if not isinstance(status, str):
        return error_response(400, "invalid_status", "Pick a valid order status.")
    result = await update_order_status(order_id, status, ip=client_ip(request.headers))
    if not result["ok"]:
        messages = {"not_found": "That order no longer exists.", "invalid_status": "Pick a valid order status.", "already_cancelled": "That order was already cancelled and refunded."}
        return error_response(400, result["code"], messages.get(result["code"], "Could not update the order."))
    return json_response({"ok": True, "order": result["order"]})
