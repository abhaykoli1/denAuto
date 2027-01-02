"""MongoDB access (Motor).

Uses MongoDB Atlas when ``MONGODB_URI`` is set and reachable. If Atlas is
unreachable (for example a sandbox without outbound access to mongodb.net)
or ``USE_INMEMORY_DB=true``, it falls back to an in-memory Mongo-compatible
store (mongomock-motor) so the app still runs end-to-end for preview/testing.
Data in the fallback does not persist across restarts — set a reachable
``MONGODB_URI`` in production.
"""

from __future__ import annotations

import logging

from . import config

log = logging.getLogger("denauto.db")

_db = None
_client = None
_using_fallback = False


def _fallback_db():
    from mongomock_motor import AsyncMongoMockClient

    client = AsyncMongoMockClient()
    return client[config.MONGODB_DB], client


async def init_db():
    global _db, _client, _using_fallback
    if _db is not None:
        return _db
    if config.USE_INMEMORY_DB or not config.MONGODB_URI:
        _db, _client = _fallback_db()
        _using_fallback = True
        log.warning("[db] using in-memory Mongo fallback (no MONGODB_URI or USE_INMEMORY_DB set)")
    else:
        from motor.motor_asyncio import AsyncIOMotorClient

        _client = AsyncIOMotorClient(config.MONGODB_URI, serverSelectionTimeoutMS=5_000)
        try:
            await _client.admin.command("ping")
            _db = _client[config.MONGODB_DB]
            _using_fallback = False
            log.info("[db] connected to MongoDB Atlas (%s)", _db.name)
        except Exception as exc:  # unreachable Atlas from this host, DNS, auth, ...
            log.warning("[db] MongoDB unreachable (%s); using in-memory fallback for this process", exc)
            _db, _client = _fallback_db()
            _using_fallback = True
    await create_indexes(_db)
    return _db


async def create_indexes(db) -> None:
    """Unique/lookup indexes — the Mongo equivalents of the old Postgres constraints."""
    specs = [
        ("members", [("phone", 1)], {"unique": True}),
        ("tables", [("name", 1)], {"unique": True}),
        ("games", [("name", 1)], {"unique": True}),
        ("games", [("sort_order", 1), ("id", 1)], {}),
        ("tables", [("game_id", 1)], {}),
        ("transactions", [("idempotency_key", 1)], {"unique": True, "sparse": True}),
        ("auth_sessions", [("token_hash", 1)], {"unique": True}),
        ("counter", [("_id", 1)], {}),
        ("sessions", [("member_id", 1), ("started_at", -1)], {}),
        ("sessions", [("status", 1), ("table_id", 1)], {}),
        ("transactions", [("member_id", 1), ("created_at", -1)], {}),
        ("transactions", [("type", 1), ("created_at", -1)], {}),
        ("logs", [("created_at", -1)], {}),
        ("logs", [("action", 1), ("created_at", -1)], {}),
        ("login_attempts", [("bucket", 1), ("created_at", -1)], {}),
        ("auth_sessions", [("expires_at", 1)], {}),
        ("cafe_orders", [("member_id", 1), ("created_at", -1)], {}),
        ("cafe_orders", [("status", 1), ("created_at", -1)], {}),
        ("tournament_entries", [("tournament_id", 1), ("member_id", 1)], {}),
        ("tournament_matches", [("tournament_id", 1), ("round", 1), ("match_no", 1)], {}),
        ("light_events", [("table_id", 1), ("created_at", -1)], {}),
    ]
    for coll_name, keys, kwargs in specs:
        try:
            await db[coll_name].create_index(keys, **kwargs)
        except Exception as exc:
            log.warning("[db] index %s.%s skipped: %s", coll_name, keys, exc)
    # Partial unique indexes (MongoDB >= 4.2 / mongomock): one running game per
    # member and per table; one charge per game.
    partials = [
        ("sessions", [("member_id", 1)], {"partialFilterExpression": {"status": "running"}}),
        ("sessions", [("table_id", 1)], {"partialFilterExpression": {"status": "running"}}),
        ("transactions", [("session_id", 1)], {"partialFilterExpression": {"type": "charge", "session_id": {"$exists": True, "$ne": None}}}),
        ("tournament_entries", [("tournament_id", 1), ("member_id", 1)], {"partialFilterExpression": {"status": "registered"}}),
    ]
    for coll_name, keys, kwargs in partials:
        try:
            await db[coll_name].create_index(keys, unique=True, name=f"partial_{coll_name}_{keys[0][0]}_{abs(hash(str(kwargs))) % 10**8}", **kwargs)
        except Exception as exc:
            log.warning("[db] partial index %s.%s skipped: %s", coll_name, keys, exc)


def get_db():
    if _db is None:
        raise RuntimeError("database not initialised — call init_db() in lifespan")
    return _db


def using_fallback() -> bool:
    return _using_fallback


def col(name: str):
    return get_db()[name]
