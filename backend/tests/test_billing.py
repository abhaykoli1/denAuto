"""Per-minute + extra-player billing: exact paise, segment changes, auto-stop."""

import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.billing import (  # noqa: E402
    billable_minutes,
    can_start_game,
    check_topup,
    compute_bill,
    cost_for_minutes,
    effective_rate_per_min,
    max_affordable_minutes,
    required_balance_to_start,
)

START = datetime(2026, 1, 15, 12, 0, tzinfo=timezone.utc)


def seg(at_min, players, rate):
    return {"from_at": START + timedelta(minutes=at_min), "player_count": players, "rate_per_min_paise": rate}


def test_billable_minutes():
    assert billable_minutes(0) == 1
    assert billable_minutes(59) == 1
    assert billable_minutes(60) == 1
    assert billable_minutes(61) == 2
    assert billable_minutes(3600) == 60


def test_effective_rate_examples_from_club():
    # 2 players at ₹5/min; +₹1/min per extra player.
    assert effective_rate_per_min(base_rate_per_min_paise=500, extra_player_rate_per_min_paise=100, base_players=2, player_count=2) == 500
    assert effective_rate_per_min(base_rate_per_min_paise=500, extra_player_rate_per_min_paise=100, base_players=2, player_count=3) == 600
    assert effective_rate_per_min(base_rate_per_min_paise=500, extra_player_rate_per_min_paise=100, base_players=2, player_count=4) == 700
    # Fewer players than base: still base rate (no discount).
    assert effective_rate_per_min(base_rate_per_min_paise=500, extra_player_rate_per_min_paise=100, base_players=2, player_count=1) == 500
    # Optional extra charge off: flat.
    assert effective_rate_per_min(base_rate_per_min_paise=500, extra_player_rate_per_min_paise=100, extra_player_charge_enabled=False, base_players=2, player_count=6) == 500


def test_cost_and_affordable_exact():
    assert cost_for_minutes(60, 500) == 30_000
    assert max_affordable_minutes(30_000, 500) == 60
    assert max_affordable_minutes(499, 500) == 0
    assert max_affordable_minutes(500, 500) == 1
    assert required_balance_to_start(5_000, 500) == 5_000
    assert can_start_game(5_000, 5_000, 500)
    assert not can_start_game(4_999, 5_000, 500)


def test_segment_bill_player_joins_mid_game():
    # 10 min at ₹5 (2 players), then 3rd player joins -> ₹6/min for 10 more minutes.
    segments = [seg(0, 2, 500), seg(10, 3, 600)]
    bill = compute_bill(segments=segments, started_at=START, now=START + timedelta(minutes=20), credit_paise=1_000_000)
    assert bill["billed_minutes"] == 20
    assert bill["amount_paise"] == 10 * 500 + 10 * 600
    assert not bill["credit_exhausted"]


def test_segment_bill_player_added_mid_minute_applies_next_minute():
    # Player added at 10:30 — minute starting 10:00 still bills ₹5, minute from 11:00 bills ₹6.
    segments = [seg(0, 2, 500), {"from_at": START + timedelta(minutes=10, seconds=30), "player_count": 3, "rate_per_min_paise": 600}]
    bill = compute_bill(segments=segments, started_at=START, now=START + timedelta(minutes=12), credit_paise=1_000_000)
    assert bill["amount_paise"] == 11 * 500 + 1 * 600


def test_bill_clamped_to_credit_and_auto_stop_moment():
    segments = [seg(0, 2, 500)]
    # Credit ₹25 -> exactly 5 affordable minutes; stopping "late" bills 5 min, ends at +5:00.
    bill = compute_bill(segments=segments, started_at=START, now=START + timedelta(minutes=90), credit_paise=2_500)
    assert bill["credit_exhausted"]
    assert bill["billed_minutes"] == 5
    assert bill["amount_paise"] == 2_500
    assert bill["ended_at"] == START + timedelta(minutes=5)
    assert bill["balance_after_paise"] == 0


def test_started_minute_counts_minimum_one():
    bill = compute_bill(segments=[seg(0, 2, 500)], started_at=START, now=START + timedelta(seconds=5), credit_paise=10_000)
    assert bill["billed_minutes"] == 1
    assert bill["amount_paise"] == 500


def test_free_session_never_exhausts():
    bill = compute_bill(segments=[seg(0, 2, 0)], started_at=START, now=START + timedelta(hours=5), credit_paise=0, billable=False)
    assert bill["amount_paise"] == 0
    assert not bill["credit_exhausted"]


def test_topup_limits():
    assert check_topup(100, 0) == ("ok", 100)
    assert check_topup(99, 0)[0] == "too_small"
    assert check_topup(10_000_001, 0)[0] == "too_large"
    assert check_topup(100, 100_000_000)[0] == "balance_limit"


def test_invalid_inputs_rejected():
    with pytest.raises(ValueError):
        effective_rate_per_min(base_rate_per_min_paise=0)
    with pytest.raises(ValueError):
        billable_minutes(-1)
    with pytest.raises(ValueError):
        cost_for_minutes(1.5, 500)
