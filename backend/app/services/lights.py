"""Automatic table lights.

Game start -> light ON. Game stop (member / owner / credit auto-stop) and
tournament match end -> light OFF (after the optional off-delay). A periodic
reconcile keeps hardware state matching reality even after a crash.

Provider (``LIGHT_PROVIDER`` env):
* ``mock`` — record the switch in Mongo only (default; handy for preview).
* ``http`` — POST ``{"device": <light_device_id>, "on": bool}`` to
  ``LIGHT_RELAY_BASE_URL`` (a tiny ESP8266/ESP32/Shelly bridge, Tasmota-style
  relay box, or any webhook relay you run in the club). Optional
  ``LIGHT_API_KEY`` is sent as ``X-Api-Key``.
* ``off`` — do not touch lights at all (state still tracked as desired).
"""

from __future__ import annotations

import logging
from datetime import timedelta

from .. import config
from ..db import col
from .common import aware, next_id, now_utc

log = logging.getLogger("denauto.lights")


async def _call_provider(table: dict, on: bool) -> dict:
    provider = config.LIGHT_PROVIDER
    device = table.get("light_device_id")
    if provider == "off":
        return {"provider": "off", "ok": True, "detail": "lights disabled"}
    if provider == "http" and config.LIGHT_RELAY_BASE_URL and device:
        try:
            import httpx

            headers = {"Content-Type": "application/json"}
            if config.LIGHT_API_KEY:
                headers["X-Api-Key"] = config.LIGHT_API_KEY
            async with httpx.AsyncClient(timeout=3.0) as client:
                resp = await client.post(
                    config.LIGHT_RELAY_BASE_URL,
                    json={"device": device, "on": on, "table": table.get("name"), "tableId": table.get("id")},
                    headers=headers,
                )
                resp.raise_for_status()
            return {"provider": "http", "ok": True, "detail": f"device {device} -> {'on' if on else 'off'}"}
        except Exception as exc:
            log.warning("[lights] relay call failed for table %s: %s", table.get("name"), exc)
            return {"provider": "http", "ok": False, "detail": str(exc)[:200]}
    if provider == "http" and not device:
        return {"provider": "http", "ok": False, "detail": "no light_device_id set for table"}
    return {"provider": "mock", "ok": True, "detail": f"device {device or '(none set)'} -> {'on' if on else 'off'} (recorded only)"}


async def set_light(table_id: int, on: bool, *, reason: str, actor: str = "system", manual_hold: bool = False) -> dict | None:
    table = await col("tables").find_one({"id": table_id})
    if not table:
        return None
    if not table.get("light_enabled", True) and on:
        return table
    result = await _call_provider(table, on)
    settings = await col("settings").find_one({"_id": "settings"}) or {}
    update = {
        "light_on": on,
        "light_source": "manual" if actor == "owner" else "auto",
        "light_pending_off_at": None,
    }
    if manual_hold:
        hold_minutes = int(settings.get("light_manual_hold_minutes", 15))
        update["light_override_until"] = now_utc() + timedelta(minutes=hold_minutes) if hold_minutes > 0 else None
    else:
        update["light_override_until"] = None
    if on:
        update["light_on_at"] = now_utc()
    await col("tables").update_one({"id": table_id}, {"$set": update})
    await col("light_events").insert_one(
        {
            "id": await next_id("light_events"),
            "table_id": table_id,
            "table_name": table.get("name"),
            "device_id": table.get("light_device_id"),
            "on": on,
            "reason": reason,
            "actor": actor,
            "provider_ok": result["ok"],
            "detail": result["detail"],
            "created_at": now_utc(),
        }
    )
    log.info("[lights] table %s light %s (%s) — %s", table.get("name"), "ON" if on else "OFF", reason, result["detail"])
    return {**table, **update}


async def light_on_for_game(table_id: int, reason: str = "game_started") -> None:
    await set_light(table_id, True, reason=reason, actor="system")


async def light_off_for_game(table_id: int, reason: str = "game_stopped") -> None:
    settings = await col("settings").find_one({"_id": "settings"}) or {}
    delay = int(settings.get("light_off_delay_seconds", 0) or 0)
    if delay > 0:
        await col("tables").update_one(
            {"id": table_id},
            {"$set": {"light_pending_off_at": now_utc() + timedelta(seconds=delay)}},
        )
        await col("light_events").insert_one(
            {"id": await next_id("light_events"), "table_id": table_id, "on": True, "reason": f"{reason}_off_scheduled", "actor": "system", "provider_ok": True, "detail": f"light off scheduled in {delay}s", "created_at": now_utc()}
        )
        return
    await set_light(table_id, False, reason=reason, actor="system")


async def reconcile_lights() -> int:
    """Desired state = a running game/match on the table (unless a manual hold is active)."""
    changed = 0
    now = now_utc()
    tables = await col("tables").find({"light_enabled": True}).to_list(length=200)
    for table in tables:
        override_until = aware(table.get("light_override_until"))
        if override_until and override_until > now:
            continue
        running = await col("sessions").find_one({"table_id": table["id"], "status": "running"})
        desired = running is not None
        pending_off = aware(table.get("light_pending_off_at"))
        if pending_off and pending_off > now and not desired:
            continue
        if bool(table.get("light_on")) != desired:
            await set_light(table["id"], desired, reason="reconcile_game_running" if desired else "reconcile_no_game")
            changed += 1
    return changed
