"""Club configuration. Secrets come only from the environment (repo-root .env)."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(_ROOT / ".env", override=False)
load_dotenv(Path(__file__).resolve().parents[1] / ".env", override=False)


def _int_env(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    try:
        return int(raw) if raw else default
    except ValueError:
        return default


CLUB_NAME = os.environ.get("CLUB_NAME", "").strip() or os.environ.get("NEXT_PUBLIC_CLUB_NAME", "").strip() or "Rowdy's Den"
CLUB_TIME_ZONE = os.environ.get("CLUB_TIMEZONE", "").strip() or os.environ.get("NEXT_PUBLIC_CLUB_TIMEZONE", "").strip() or "Asia/Kolkata"

MONGODB_URI = os.environ.get("MONGODB_URI", "").strip()
# Legacy name kept so an existing .env with DATABASE_URL=mongodb://... also works.
if not MONGODB_URI and os.environ.get("DATABASE_URL", "").strip().startswith("mongodb"):
    MONGODB_URI = os.environ["DATABASE_URL"].strip()
MONGODB_DB = os.environ.get("MONGODB_DB", "").strip() or "denauto"
USE_INMEMORY_DB = os.environ.get("USE_INMEMORY_DB", "").strip().lower() in ("1", "true", "yes")

SESSION_SECRET = os.environ.get("SESSION_SECRET", "")
OWNER_USERNAME = os.environ.get("OWNER_USERNAME", "").strip()
OWNER_PASSWORD_HASH = os.environ.get("OWNER_PASSWORD_HASH", "").strip()
OWNER_PASSWORD = os.environ.get("OWNER_PASSWORD", "")
CRON_SECRET = os.environ.get("CRON_SECRET", "").strip()
INTERNAL_API_SECRET = os.environ.get("INTERNAL_API_SECRET", "").strip() or CRON_SECRET
ALLOW_EMBEDDING = os.environ.get("ALLOW_EMBEDDING", "").strip().lower() == "true"
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "").strip().lower()

MEMBER_SESSION_SECONDS = 30 * 24 * 60 * 60
OWNER_SESSION_SECONDS = 12 * 60 * 60

RATE_LIMITS = {
    "window_seconds": 15 * 60,
    "per_account": 5,
    "per_ip": 30,
    "registrations_per_ip_per_hour": 10,
    "global_owner_attempts": 20,
}

# --- Pricing defaults (per minute, integer paise) ---------------------------
# Example from the club: 2 players -> ₹5/min; one extra player -> +₹1/min.
DEFAULTS = {
    "rate_per_min_paise": 500,          # ₹5 per minute (base players)
    "extra_player_rate_per_min_paise": 100,  # ₹1 per minute per extra player
    "extra_player_charge_enabled": True,
    "base_players": 2,
    "max_players": 6,
    "min_balance_paise": 5_000,         # ₹50
    "light_off_delay_seconds": 0,
    "light_manual_hold_minutes": 15,
    "table_names": ["Table 1", "Table 2", "Table 3", "Table 4", "Table 5", "Table 6"],
}

# --- Lights / IoT ------------------------------------------------------------
# LIGHT_PROVIDER: mock (record only, default) | http (call a relay) | off
LIGHT_PROVIDER = os.environ.get("LIGHT_PROVIDER", "mock").strip().lower() or "mock"
LIGHT_RELAY_BASE_URL = os.environ.get("LIGHT_RELAY_BASE_URL", "").strip().rstrip("/")
LIGHT_API_KEY = os.environ.get("LIGHT_API_KEY", "").strip()

SWEEP_INTERVAL_SECONDS = _int_env("SWEEP_INTERVAL_SECONDS", 5)


def internal_secret_ok(provided: str) -> bool:
    secret = INTERNAL_API_SECRET
    if not secret:
        return False
    return provided in (secret, f"Bearer {secret}")
