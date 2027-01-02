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


_GAME_SEEDS = [
    # name, description, base paise/min, extra paise/min, extra enabled, base players, max players
    ("Snooker", "Full-size snooker tables", None, None, None, None, None),  # club defaults
    ("Pool", "8-ball pool tables", 400, 100, True, 2, 4),
    ("PlayStation", "PS5 console stations", 200, 100, True, 2, 4),
    ("Chess Board", "Classic chess boards", 200, 0, False, 2, 2),
    ("Carrom", "Carrom boards", 300, 100, True, 2, 4),
]
_TABLE_GAME_ORDER = ["Snooker", "Snooker", "Pool", "Pool", "PlayStation", "Chess Board"]


async def _seed_games(settings: dict) -> dict:
    """Create the default game types once; returns {name: id}."""
    existing = {g["name"]: g["id"] async for g in col("games").find({})}
    if existing:
        return existing
    ids = {}
    for index, (name, desc, rate, extra, enabled, base_p, max_p) in enumerate(_GAME_SEEDS):
        gid = await next_id("games")
        await col("games").insert_one(
            {
                "id": gid,
                "name": name,
                "description": desc,
                "rate_per_min_paise": int(settings.get("rate_per_min_paise", config.DEFAULTS["rate_per_min_paise"])) if rate is None else rate,
                "extra_player_rate_per_min_paise": int(settings.get("extra_player_rate_per_min_paise", config.DEFAULTS["extra_player_rate_per_min_paise"])) if extra is None else extra,
                "extra_player_charge_enabled": bool(settings.get("extra_player_charge_enabled", True)) if enabled is None else enabled,
                "base_players": int(settings.get("base_players", 2)) if base_p is None else base_p,
                "max_players": int(settings.get("max_players", 6)) if max_p is None else max_p,
                "is_active": True,
                "sort_order": index + 1,
                "created_at": now_utc(),
            }
        )
        ids[name] = gid
    return ids


async def ensure_seed_data() -> None:
    settings = await get_settings()
    game_ids = await _seed_games(settings)
    count = await col("tables").count_documents({})
    if count == 0:
        for index, name in enumerate(config.DEFAULTS["table_names"]):
            await col("tables").insert_one(
                {
                    "id": await next_id("tables"),
                    "name": name,
                    "position": index + 1,
                    "game_id": game_ids.get(_TABLE_GAME_ORDER[index]) if index < len(_TABLE_GAME_ORDER) else game_ids.get("Snooker"),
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
    # Backfill older tables (created before game types existed) to Snooker.
    snooker_id = game_ids.get("Snooker")
    if snooker_id:
        await col("tables").update_many(
            {"$or": [{"game_id": {"$exists": False}}, {"game_id": None}]},
            {"$set": {"game_id": snooker_id}},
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


def resolve_pricing(table: dict, settings: dict, game: dict | None = None) -> dict:
    """Effective pricing for a table: table override -> its game's rate -> club default."""
    game = game or {}

    def pick(field):
        value = table.get(field)
        if value is not None:
            return value
        value = game.get(field)
        if value is not None:
            return value
        return settings.get(field)

    max_players = table.get("max_players")
    if max_players is None:
        max_players = game.get("max_players")
    if max_players is None:
        max_players = settings.get("max_players", 6)
    return {
        "base_rate_per_min_paise": int(pick("rate_per_min_paise")),
        "extra_player_rate_per_min_paise": int(pick("extra_player_rate_per_min_paise")),
        "extra_player_charge_enabled": bool(pick("extra_player_charge_enabled")),
        "base_players": int(pick("base_players")),
        "max_players": int(max_players),
    }


def game_view(doc: dict, table_count: int = 0) -> dict:
    return {
        "id": doc["id"],
        "name": doc.get("name", ""),
        "description": doc.get("description"),
        "ratePerMinPaise": int(doc.get("rate_per_min_paise", 0)),
        "extraPlayerRatePerMinPaise": int(doc.get("extra_player_rate_per_min_paise", 0)),
        "extraPlayerChargeEnabled": bool(doc.get("extra_player_charge_enabled", True)),
        "basePlayers": int(doc.get("base_players", 2)),
        "maxPlayers": int(doc.get("max_players", 6)),
        "isActive": bool(doc.get("is_active", True)),
        "sortOrder": int(doc.get("sort_order", 0)),
        "tableCount": int(table_count),
        "createdAt": iso(doc.get("created_at")),
    }


async def get_game(game_id) -> dict | None:
    if not game_id:
        return None
    try:
        game_id = int(game_id)
    except (TypeError, ValueError):
        return None
    return await col("games").find_one({"id": game_id})


async def list_game_types() -> list[dict]:
    games = await col("games").find({}).sort([("sort_order", 1), ("id", 1)]).to_list(length=200)
    counts: dict[int, int] = {}
    async for t in col("tables").find({}, {"game_id": 1}):
        gid = t.get("game_id")
        if gid is not None:
            counts[gid] = counts.get(gid, 0) + 1
    return [game_view(g, counts.get(g["id"], 0)) for g in games]


def public_member(doc: dict) -> dict:
    return {
        "id": doc["id"],
        "name": doc["name"],
        "phone": doc["phone"],
        "creditPaise": int(doc.get("credit_paise", 0)),
        "createdAt": iso(doc.get("created_at")),
    }
