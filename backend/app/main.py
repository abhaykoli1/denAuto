"""Rowdy's Den API — FastAPI + MongoDB backend for the snooker club app.

Run (from repo root):  uvicorn app.main:app --app-dir backend --port 8000
The Next.js frontend proxies /api/* here (see next.config.ts rewrites).
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from . import config
from .db import init_db
from .routers import auth, cafe, games, internal, owner, tournaments
from .services.common import ensure_seed_data
from .services.games import sweep_expired_games
from .services.lights import reconcile_lights

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("denauto")

_job_task: asyncio.Task | None = None
_tick = 0


async def _background_loop():
    global _tick
    while True:
        await asyncio.sleep(config.SWEEP_INTERVAL_SECONDS)
        try:
            stopped = await sweep_expired_games()
            if stopped:
                log.info("[jobs] auto-stopped %d game(s) — credit ran out, lights off", stopped)
            await reconcile_lights()
            _tick += 1
            if _tick % 120 == 0:
                from .security import prune_security_tables

                await prune_security_tables()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log.warning("[jobs] background sweep failed: %s", exc)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _job_task
    await init_db()
    await ensure_seed_data()
    log.info("[startup] %s API ready (lights provider=%s)", config.CLUB_NAME, config.LIGHT_PROVIDER)
    _job_task = asyncio.create_task(_background_loop())
    try:
        yield
    finally:
        if _job_task:
            _job_task.cancel()


app = FastAPI(title=f"{config.CLUB_NAME} API", version="2.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(games.router)
app.include_router(auth.router)
app.include_router(owner.router)
app.include_router(cafe.router)
app.include_router(tournaments.router)
app.include_router(internal.router)


@app.get("/")
async def root():
    return {"ok": True, "service": f"{config.CLUB_NAME} API", "version": "2.0.0", "docs": "/docs"}
