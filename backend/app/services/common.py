"""Shared helpers: sequential ids, settings, logs, serialisation, time."""

from __future__ import annotations

from datetime import datetime, timezone

from pymongo import ReturnDocument

from .. import config
from ..db import col


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def aware(value):
    """Mongo/PyMongo return naive UTC datetimes; normalise before comparing."""
    if isinstance(value, datetime) and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


async def next_id(counter: str) -> int:
    doc = await col("counter").find_one_and_update(
        {"_id": counter},
        {"$inc": {"seq": 1}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    return int(doc["seq"])


def iso(value):
    if value is None:
        return None
    if isinstance(value, datetime):
        dt = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    return value


async def write_log(entry: dict, session=None) -> None:
    doc = {
        "id": await next_id("logs"),
        "created_at": now_utc(),
        "actor": entry.get("actor", "system"),
        "member_id": entry.get("member_id"),
        "action": entry.get("action", "event"),
        "message": (entry.get("message") or "")[:500],
        "meta": entry.get("meta"),
        "ip": (entry.get("ip") or None) and str(entry["ip"])[:64],
    }
    await col("logs").insert_one(doc)


async def log_event(entry: dict) -> None:
    try:
        await write_log(entry)
    except Exception as exc:  # logging must never break a request
        print(f"[logs] could not write activity log: {exc}")


# --- settings -----------------------------------------------------------------

_DEFAULT_SETTINGS = {
    "_id": "settings",
    "rate_per_min_paise": config.DEFAULTS["rate_per_min_paise"],
    "extra_player_rate_per_min_paise": config.DEFAULTS["extra_player_rate_per_min_paise"],
    "extra_player_charge_enabled": config.DEFAULTS["extra_player_charge_enabled"],
    "base_players": config.DEFAULTS["base_players"],
    "max_players": config.DEFAULTS["max_players"],
    "min_balance_paise": config.DEFAULTS["min_balance_paise"],
    "light_off_delay_seconds": config.DEFAULTS["light_off_delay_seconds"],
    "light_manual_hold_minutes": config.DEFAULTS["light_manual_hold_minutes"],
    "updated_at": None,
}


async def get_settings() -> dict:
    doc = await col("settings").find_one({"_id": "settings"})
    if doc:
        return doc
    doc = dict(_DEFAULT_SETTINGS)
    doc["updated_at"] = now_utc()
    try:
        await col("settings").insert_one(doc)
    except Exception:
        pass
    existing = await col("settings").find_one({"_id": "settings"})
    return existing or doc


def settings_view(doc: dict) -> dict:
    rate = int(doc.get("rate_per_min_paise", config.DEFAULTS["rate_per_min_paise"]))
    return {
        "ratePerMinPaise": rate,
        "hourlyRatePaise": rate * 60,  # legacy alias for older clients
        "extraPlayerRatePerMinPaise": int(doc.get("extra_player_rate_per_min_paise", config.DEFAULTS["extra_player_rate_per_min_paise"])),
        "extraPlayerChargeEnabled": bool(doc.get("extra_player_charge_enabled", True)),
        "basePlayers": int(doc.get("base_players", 2)),
        "maxPlayers": int(doc.get("max_players", 6)),
        "minBalancePaise": int(doc.get("min_balance_paise", config.DEFAULTS["min_balance_paise"])),
        "lightOffDelaySeconds": int(doc.get("light_off_delay_seconds", 0)),
        "lightManualHoldMinutes": int(doc.get("light_manual_hold_minutes", 15)),
    }


async def ensure_seed_data() -> None:
    await get_settings()
    count = await col("tables").count_documents({})
    if count == 0:
        for index, name in enumerate(config.DEFAULTS["table_names"]):
            await col("tables").insert_one(
                {
                    "id": await next_id("tables"),
                    "name": name,
                    "position": index + 1,
                    "is_active": True,
                    "rate_per_min_paise": None,
                    "extra_player_rate_per_min_paise": None,
                    "extra_player_charge_enabled": None,
                    "base_players": None,
                    "max_players": None,
                    "light_device_id": None,
                    "light_enabled": True,
                    "light_on": False,
                    "light_source": None,
                    "light_on_at": None,
                    "light_override_until": None,
                    "light_pending_off_at": None,
                    "created_at": now_utc(),
                }
            )
    cafe_count = await col("cafe_items").count_documents({})
    if cafe_count == 0:
        seed_items = [
            ("Cold Coffee", "Cafe", 8000, "☕", "Chilled, blended thick"),
            ("Masala Coke", "Cafe", 5000, "🥤", "Classic street-style masala soda"),
            ("Peri Peri Fries", "Snacks", 9000, "🍟", "With peri peri dust"),
            ("Cheese Maggi", "Snacks", 10000, "🍜", "Loaded cheese maggi bowl"),
            ("Grilled Sandwich", "Snacks", 11000, "🥪", "Bombay grille, mint chutney"),
            ("Virgin Mint Mojito", "Drinks", 9000, "🍹", "Mint, lime and soda"),
            ("Masala Maggi", "Snacks", 8000, "🍜", "Extra masala, extra nostalgia"),
            ("Brownie with Ice Cream", "Desserts", 12000, "🍰", "Warm brownie, vanilla scoop"),
        ]
        for i, (name, cat, price, icon, desc) in enumerate(seed_items):
            await col("cafe_items").insert_one(
                {"id": await next_id("cafe_items"), "name": name, "category": cat, "price_paise": price, "description": desc, "icon": icon, "is_available": True, "sort_order": i, "created_at": now_utc()}
            )


def resolve_pricing(table: dict, settings: dict) -> dict:
    """Effective pricing for a table: table override -> club default."""
    def pick(field, club_field):
        value = table.get(field)
        return settings.get(club_field) if value is None else value

    return {
        "base_rate_per_min_paise": int(pick("rate_per_min_paise", "rate_per_min_paise")),
        "extra_player_rate_per_min_paise": int(pick("extra_player_rate_per_min_paise", "extra_player_rate_per_min_paise")),
        "extra_player_charge_enabled": bool(pick("extra_player_charge_enabled", "extra_player_charge_enabled")),
        "base_players": int(pick("base_players", "base_players")),
        "max_players": int(table.get("max_players") or settings.get("max_players", 6)),
    }


def public_member(doc: dict) -> dict:
    return {
        "id": doc["id"],
        "name": doc["name"],
        "phone": doc["phone"],
        "creditPaise": int(doc.get("credit_paise", 0)),
        "createdAt": iso(doc.get("created_at")),
    }
