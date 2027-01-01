import { describe, expect, it } from "vitest";
import {
  affordableMinutesSegments,
  autoStopAtSegmentsMs,
  billableMinutes,
  calculateBill,
  canStartGame,
  chargeSoFarSegments,
  checkTopUp,
  costForMinutes,
  effectiveRatePerMin,
  maxAffordableMinutes,
  requiredBalanceToStart,
  type RateSegment,
} from "../src/lib/billing";

const START = Date.UTC(2026, 0, 15, 12, 0, 0);
const MIN = 60_000;

function seg(atMin: number, players: number, rate: number): RateSegment {
  return { fromAtMs: START + atMin * MIN, playerCount: players, ratePerMinPaise: rate };
}

describe("billableMinutes — every started minute counts, minimum one", () => {
  it.each([
    [0, 1],
    [59, 1],
    [60, 1],
    [61, 2],
    [3599, 60],
    [3600, 60],
    [3601, 61],
  ])("%i seconds → %i minute(s)", (seconds, minutes) => {
    expect(billableMinutes(seconds)).toBe(minutes);
  });
  it("rejects negative/fractional input", () => {
    expect(() => billableMinutes(-1)).toThrow(RangeError);
    expect(() => billableMinutes(1.5)).toThrow(RangeError);
  });
});

describe("effectiveRatePerMin — the club example: 2 players ₹5/min, +₹1/min per extra", () => {
  const pricing = { baseRatePerMinPaise: 500, extraPlayerRatePerMinPaise: 100, extraPlayerChargeEnabled: true, basePlayers: 2 };
  it("charges base for 1-2 players, +₹1/min for each extra", () => {
    expect(effectiveRatePerMin(pricing, 1)).toBe(500);
    expect(effectiveRatePerMin(pricing, 2)).toBe(500);
    expect(effectiveRatePerMin(pricing, 3)).toBe(600);
    expect(effectiveRatePerMin(pricing, 4)).toBe(700);
  });
  it("is flat when the optional extra-player charge is off", () => {
    expect(effectiveRatePerMin({ ...pricing, extraPlayerChargeEnabled: false }, 6)).toBe(500);
  });
});

describe("per-minute pricing is exact (no rounding)", () => {
  it("costs minutes × rate", () => {
    expect(costForMinutes(60, 500)).toBe(30_000);
    expect(costForMinutes(1, 333)).toBe(333);
    expect(costForMinutes(0, 500)).toBe(0);
  });
  it("maxAffordableMinutes is exact division", () => {
    expect(maxAffordableMinutes(30_000, 500)).toBe(60);
    expect(maxAffordableMinutes(499, 500)).toBe(0);
    expect(maxAffordableMinutes(500, 500)).toBe(1);
  });
  it("required balance to start", () => {
    expect(requiredBalanceToStart(5_000, 500)).toBe(5_000);
    expect(requiredBalanceToStart(100, 500)).toBe(500);
    expect(canStartGame(5_000, 5_000, 500)).toBe(true);
    expect(canStartGame(4_999, 5_000, 500)).toBe(false);
  });
});

describe("segment billing — player joins mid-game", () => {
  const segments = [seg(0, 2, 500), seg(10, 3, 600)];
  it("bills each minute at the rate active at its start", () => {
    const bill = calculateBill({ startedAtMs: START, nowMs: START + 20 * MIN, creditPaise: 1_000_000, segments });
    expect(bill.billedMinutes).toBe(20);
    expect(bill.amountPaise).toBe(10 * 500 + 10 * 600);
    expect(bill.creditExhausted).toBe(false);
  });
  it("player added mid-minute pays the new rate from the next minute", () => {
    const mid: RateSegment[] = [seg(0, 2, 500), { fromAtMs: START + 10 * MIN + 30_000, playerCount: 3, ratePerMinPaise: 600 }];
    const bill = calculateBill({ startedAtMs: START, nowMs: START + 12 * MIN, creditPaise: 1_000_000, segments: mid });
    expect(bill.amountPaise).toBe(11 * 500 + 600);
  });
  it("chargeSoFarSegments matches calculateBill", () => {
    expect(chargeSoFarSegments({ startedAtMs: START, nowMs: START + 20 * MIN, creditPaise: 1_000_000, segments })).toBe(11_000);
  });
});

describe("auto-stop clamps the bill to the credit", () => {
  const segments = [seg(0, 2, 500)];
  it("₹25 credit = exactly 5 minutes, however late the stop is noticed", () => {
    expect(affordableMinutesSegments(segments, 2_500)).toBe(5);
    expect(autoStopAtSegmentsMs(segments, START, 2_500)).toBe(START + 5 * MIN);
    const bill = calculateBill({ startedAtMs: START, nowMs: START + 90 * MIN, creditPaise: 2_500, segments });
    expect(bill.creditExhausted).toBe(true);
    expect(bill.billedMinutes).toBe(5);
    expect(bill.amountPaise).toBe(2_500);
    expect(bill.balanceAfterPaise).toBe(0);
    expect(bill.endedAtMs).toBe(START + 5 * MIN);
  });
  it("minimum one minute for a normal stop", () => {
    const bill = calculateBill({ startedAtMs: START, nowMs: START + 5_000, creditPaise: 10_000, segments });
    expect(bill.billedMinutes).toBe(1);
    expect(bill.amountPaise).toBe(500);
  });
  it("free (tournament) sessions never exhaust or charge", () => {
    const bill = calculateBill({
      startedAtMs: START,
      nowMs: START + 5 * 60 * MIN,
      creditPaise: 0,
      segments: [seg(0, 2, 0)],
      billable: false,
    });
    expect(bill.amountPaise).toBe(0);
    expect(bill.creditExhausted).toBe(false);
    expect(autoStopAtSegmentsMs([seg(0, 2, 0)], START, 0)).toBeNull();
  });
});

describe("top-up validation", () => {
  it("enforces limits", () => {
    expect(checkTopUp(100, 0)).toEqual({ ok: true, balanceAfterPaise: 100 });
    expect(checkTopUp(99, 0)).toEqual({ ok: false, code: "too_small" });
    expect(checkTopUp(10_000_001, 0)).toEqual({ ok: false, code: "too_large" });
    expect(checkTopUp(100, 100_000_000)).toEqual({ ok: false, code: "balance_limit" });
  });
});
