"""Internal endpoints used by the Next.js background job and external
schedulers. Guarded by INTERNAL_API_SECRET / CRON_SECRET."""

from __future__ import annotations

from fastapi import APIRouter, Request

from .. import config, security
from ..services.common import ensure_seed_data, write_log
from ..services.games import sweep_expired_games
from ..services.lights import reconcile_lights
from .common import error_response, json_response, parse_body

router = APIRouter(tags=["internal"])


def _secret_ok(request: Request) -> bool:
    provided = request.headers.get("x-internal-secret") or request.headers.get("authorization") or ""
    return config.internal_secret_ok(provided)


@router.post("/api/internal/sweep")
async def internal_sweep(request: Request):
    if not _secret_ok(request):
        return error_response(401, "unauthorized", "Unauthorized.")
    stopped = await sweep_expired_games()
    reconciled = await reconcile_lights()
    return json_response({"ok": True, "stopped": stopped, "lightsReconciled": reconciled})


@router.post("/api/cron/sweep")
async def cron_sweep(request: Request):
    secret = config.CRON_SECRET
    if not secret or len(secret) < 16:
        return error_response(404, "not_found", "Not found.")
    provided = request.headers.get("authorization") or ""
    if not security.safe_equal(provided, f"Bearer {secret}"):
        return error_response(401, "unauthorized", "Unauthorized.")
    stopped = await sweep_expired_games()
    reconciled = await reconcile_lights()
    return json_response({"ok": True, "stopped": stopped, "lightsReconciled": reconciled})


@router.post("/api/internal/seed")
async def internal_seed(request: Request):
    if not _secret_ok(request):
        return error_response(401, "unauthorized", "Unauthorized.")
    await ensure_seed_data()
    return json_response({"ok": True})


@router.post("/api/internal/log")
async def internal_log(request: Request):
    if not _secret_ok(request):
        return error_response(401, "unauthorized", "Unauthorized.")
    body = await parse_body(request)
    await write_log(
        {
            "actor": body.get("actor", "system") if isinstance(body.get("actor"), str) else "system",
            "action": body.get("action", "event") if isinstance(body.get("action"), str) else "event",
            "member_id": body.get("memberId") if isinstance(body.get("memberId"), int) else None,
            "message": body.get("message", "") if isinstance(body.get("message"), str) else "",
            "meta": body.get("meta") if isinstance(body.get("meta"), dict) else None,
            "ip": body.get("ip") if isinstance(body.get("ip"), str) else None,
        }
    )
    return json_response({"ok": True})
