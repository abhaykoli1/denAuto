"""Billing rules — pure functions, integer paise only, no I/O.

Per-minute pricing (the club's model):

* A table has a **base rate per minute** for up to ``base_players`` players
  (default: 2 players at ₹5/min).
* Every player above ``base_players`` adds an **extra-player charge per
  minute** (default: ₹1/min). This charge is optional per table/club — when
  disabled the rate is flat regardless of player count.
* ``effective_rate = base + max(0, players - base_players) * extra`` (when enabled).

A game records **rate segments**: each time the player count changes a new
segment starts. Billing walks minute-by-minute from the start; minute *k*
covers ``[start + k*60s, start + (k+1)*60s)`` and is charged at the segment
rate active at that minute's start. Every started minute counts, minimum one
(unless the member could afford zero minutes — see ``compute_bill``).

A bill can never exceed the member's credit. The last affordable minute
fixes the exact auto-stop moment, so bills are clamped to it however late
the stop is noticed.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

LIMITS = {
    "min_rate_per_min_paise": 1,             # ₹0.01/min
    "max_rate_per_min_paise": 100_000,       # ₹1,000/min
    "max_extra_player_rate_paise": 100_000,
    "min_topup_paise": 100,                  # ₹1
    "max_topup_paise": 10_000_000,           # ₹1,00,000
    "max_balance_paise": 100_000_000,        # ₹10,00,000
    "max_min_balance_paise": 1_000_000,      # ₹10,000
    "min_players": 1,
    "max_players_cap": 20,
}

# Backward-compatible alias names used by older code paths.
MIN_RATE_PER_MIN_PAISE = LIMITS["min_rate_per_min_paise"]


def _assert_int(value, name: str, minimum: int) -> None:
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise ValueError(f"{name} must be an integer >= {minimum} (got {value!r})")


def billable_minutes(elapsed_seconds: int) -> int:
    _assert_int(elapsed_seconds, "elapsed_seconds", 0)
    return max(1, (elapsed_seconds + 59) // 60)


def effective_rate_per_min(
    *,
    base_rate_per_min_paise: int,
    extra_player_rate_per_min_paise: int = 0,
    extra_player_charge_enabled: bool = True,
    base_players: int = 2,
    player_count: int = 2,
) -> int:
    _assert_int(base_rate_per_min_paise, "base_rate_per_min_paise", 1)
    _assert_int(extra_player_rate_per_min_paise, "extra_player_rate_per_min_paise", 0)
    _assert_int(base_players, "base_players", 1)
    _assert_int(player_count, "player_count", 1)
    if not extra_player_charge_enabled:
        return base_rate_per_min_paise
    extra_players = max(0, player_count - base_players)
    return base_rate_per_min_paise + extra_players * extra_player_rate_per_min_paise


def cost_for_minutes(minutes: int, rate_per_min_paise: int) -> int:
    _assert_int(minutes, "minutes", 0)
    _assert_int(rate_per_min_paise, "rate_per_min_paise", 1)
    return minutes * rate_per_min_paise


def max_affordable_minutes(credit_paise: int, rate_per_min_paise: int) -> int:
    _assert_int(credit_paise, "credit_paise", 0)
    _assert_int(rate_per_min_paise, "rate_per_min_paise", 1)
    return credit_paise // rate_per_min_paise


def required_balance_to_start(min_balance_paise: int, rate_per_min_paise: int) -> int:
    _assert_int(min_balance_paise, "min_balance_paise", 0)
    _assert_int(rate_per_min_paise, "rate_per_min_paise", 1)
    return max(min_balance_paise, rate_per_min_paise, 1)


def can_start_game(credit_paise: int, min_balance_paise: int, rate_per_min_paise: int) -> bool:
    _assert_int(credit_paise, "credit_paise", 0)
    return credit_paise >= required_balance_to_start(min_balance_paise, rate_per_min_paise)


def check_topup(amount_paise, current_credit_paise):
    """Returns ('ok', balance_after) or ('too_small'|'too_large'|..., None)."""
    if isinstance(amount_paise, bool) or not isinstance(amount_paise, int) or not isinstance(current_credit_paise, int) or current_credit_paise < 0:
        return ("invalid_amount", None)
    if amount_paise < LIMITS["min_topup_paise"]:
        return ("too_small", None)
    if amount_paise > LIMITS["max_topup_paise"]:
        return ("too_large", None)
    after = current_credit_paise + amount_paise
    if after > LIMITS["max_balance_paise"]:
        return ("balance_limit", None)
    return ("ok", after)


def is_valid_rate_per_min(paise) -> bool:
    return isinstance(paise, int) and not isinstance(paise, bool) and LIMITS["min_rate_per_min_paise"] <= paise <= LIMITS["max_rate_per_min_paise"]


def is_valid_extra_rate(paise) -> bool:
    return isinstance(paise, int) and not isinstance(paise, bool) and 0 <= paise <= LIMITS["max_extra_player_rate_paise"]


def is_valid_min_balance(paise) -> bool:
    return isinstance(paise, int) and not isinstance(paise, bool) and 0 <= paise <= LIMITS["max_min_balance_paise"]


# --- Segment-aware billing ---------------------------------------------------

def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def rate_for_minute(segments, started_at: datetime, minute_index: int) -> int:
    """Rate (paise/min) charged for minute ``minute_index`` (0-based)."""
    minute_start = started_at + timedelta(seconds=60 * minute_index)
    rate = segments[0]["rate_per_min_paise"] if segments else 0
    for seg in segments:
        if _as_utc(seg["from_at"]) <= minute_start:
            rate = seg["rate_per_min_paise"]
        else:
            break
    return int(rate)


def segment_amounts(segments, started_at: datetime, billed_minutes_total: int):
    """Aggregate billed minutes by rate: returns [{rate_per_min_paise, minutes, amount_paise}]."""
    buckets: dict[int, int] = {}
    order: list[int] = []
    for k in range(billed_minutes_total):
        r = rate_for_minute(segments, started_at, k)
        if r not in buckets:
            order.append(r)
        buckets[r] = buckets.get(r, 0) + 1
    return [
        {"rate_per_min_paise": r, "minutes": buckets[r], "amount_paise": r * buckets[r]}
        for r in order
    ]


def affordable_minutes(segments, started_at: datetime, credit_paise: int) -> int:
    """Largest whole number of minutes (from start) whose price <= credit."""
    if not segments or segments[0]["rate_per_min_paise"] == 0 and all(s["rate_per_min_paise"] == 0 for s in segments):
        return 10**9  # free (tournament) session: never runs out
    total = 0
    n = 0
    while True:
        r = rate_for_minute(segments, started_at, n)
        if r <= 0:
            return 10**9
        if total + r > credit_paise:
            return n
        total += r
        n += 1
        if n > 100_000:  # safety: nobody plays 100k minutes on one credit
            return n


def auto_stop_at(segments, started_at: datetime, credit_paise: int):
    started_at = _as_utc(started_at)
    n = affordable_minutes(segments, started_at, credit_paise)
    if n >= 10**9:
        return None
    return started_at + timedelta(minutes=n)


def compute_bill(*, segments, started_at: datetime, now: datetime, credit_paise: int, billable: bool = True):
    """The bill for stopping a billable session at ``now``.

    Returns dict: ended_at, elapsed_seconds, billed_minutes, amount_paise,
    balance_after_paise, credit_exhausted, breakdown.
    """
    started_at = _as_utc(started_at)
    now = _as_utc(now)
    if not billable:
        elapsed = max(0, int((now - started_at).total_seconds()))
        return {
            "ended_at": now,
            "elapsed_seconds": elapsed,
            "billed_minutes": billable_minutes(elapsed),
            "amount_paise": 0,
            "balance_after_paise": credit_paise,
            "credit_exhausted": False,
            "breakdown": [],
        }

    n_aff = affordable_minutes(segments, started_at, credit_paise)
    deadline = started_at + timedelta(minutes=n_aff) if n_aff < 10**9 else None
    credit_exhausted = deadline is not None and now >= deadline
    ended_at = max(started_at, min(now, deadline)) if deadline else max(started_at, now)
    elapsed_seconds = int((ended_at - started_at).total_seconds())
    if elapsed_seconds <= 0:
        billed = 1
    else:
        billed = billable_minutes(elapsed_seconds)
    if billed > n_aff:
        billed = n_aff
    amount = sum(rate_for_minute(segments, started_at, k) for k in range(billed))
    amount = min(amount, credit_paise)
    return {
        "ended_at": ended_at,
        "elapsed_seconds": elapsed_seconds,
        "billed_minutes": billed,
        "amount_paise": amount,
        "balance_after_paise": credit_paise - amount,
        "credit_exhausted": credit_exhausted,
        "breakdown": segment_amounts(segments, started_at, billed),
    }


def charge_so_far(*, segments, started_at: datetime, now: datetime, credit_paise: int, billable: bool = True) -> int:
    return compute_bill(segments=segments, started_at=started_at, now=now, credit_paise=credit_paise, billable=billable)["amount_paise"]
