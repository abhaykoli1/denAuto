import { describe, expect, it } from "vitest";
import {
  LIMITS,
  autoStopAtMs,
  billableMinutes,
  calculateBill,
  canStartGame,
  chargeSoFar,
  checkTopUp,
  costForMinutes,
  isValidHourlyRate,
  isValidMinBalance,
  maxAffordableMinutes,
  requiredBalanceToStart,
} from "../src/lib/billing";

const RS_200_PER_HOUR = 20_000;
const MINUTE = 60_000;
const START = Date.UTC(2026, 0, 15, 12, 0, 0);

/** Small deterministic generator so the fuzz tests are repeatable. */
function makeRandom(seed: number) {
  let state = seed >>> 0;
  return (maxExclusive: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % maxExclusive;
  };
}

describe("billableMinutes — every started minute counts, minimum one", () => {
  it.each([
    [0, 1],
    [1, 1],
    [59, 1],
    [60, 1],
    [61, 2],
    [119, 2],
    [120, 2],
    [121, 3],
    [3600, 60],
    [3601, 61],
  ])("%i seconds → %i minute(s)", (seconds, minutes) => {
    expect(billableMinutes(seconds)).toBe(minutes);
  });

  it("rejects negative, fractional and non-numeric input", () => {
    expect(() => billableMinutes(-1)).toThrow(RangeError);
    expect(() => billableMinutes(1.5)).toThrow(RangeError);
    expect(() => billableMinutes(Number.NaN)).toThrow(RangeError);
  });
});

describe("costForMinutes — per-minute price from the hourly rate", () => {
  it("charges exactly the hourly rate for 60 minutes", () => {
    for (const rate of [100, 9_999, 15_000, RS_200_PER_HOUR, 25_001, 1_000_000]) {
      expect(costForMinutes(60, rate)).toBe(rate);
      expect(costForMinutes(120, rate)).toBe(rate * 2);
    }
  });

  it("rounds each bill half-up to a whole paisa", () => {
    // ₹200/hour is 333.33… paise per minute
    expect(costForMinutes(1, RS_200_PER_HOUR)).toBe(333);
    expect(costForMinutes(2, RS_200_PER_HOUR)).toBe(667);
    expect(costForMinutes(3, RS_200_PER_HOUR)).toBe(1_000);
    expect(costForMinutes(45, RS_200_PER_HOUR)).toBe(15_000);
    // exactly half a paisa rounds up: 1 minute at 90 paise/hour = 1.5 paise
    expect(costForMinutes(1, 90)).toBe(2);
    // just under half rounds down: 1 minute at 89 paise/hour = 1.48 paise
    expect(costForMinutes(1, 89)).toBe(1);
  });

  it("is exact when the rate divides evenly", () => {
    expect(costForMinutes(1, 6_000)).toBe(100);
    expect(costForMinutes(17, 6_000)).toBe(1_700);
  });

  it("costs nothing for zero minutes", () => {
    expect(costForMinutes(0, RS_200_PER_HOUR)).toBe(0);
  });

  it("always returns an integer and never decreases as minutes grow", () => {
    for (const rate of [100, 7_777, RS_200_PER_HOUR, 33_333]) {
      let previous = 0;
      for (let minutes = 0; minutes <= 600; minutes++) {
        const cost = costForMinutes(minutes, rate);
        expect(Number.isInteger(cost)).toBe(true);
        expect(cost).toBeGreaterThanOrEqual(previous);
        previous = cost;
      }
    }
  });

  it("stays within half a paisa of the exact value", () => {
    for (const rate of [100, 7_777, RS_200_PER_HOUR, 33_333]) {
      for (let minutes = 0; minutes <= 300; minutes++) {
        const exact = (minutes * rate) / 60;
        expect(Math.abs(costForMinutes(minutes, rate) - exact)).toBeLessThanOrEqual(0.5);
      }
    }
  });

  it("rejects fractional or negative amounts instead of guessing", () => {
    expect(() => costForMinutes(1.5, RS_200_PER_HOUR)).toThrow(RangeError);
    expect(() => costForMinutes(-1, RS_200_PER_HOUR)).toThrow(RangeError);
    expect(() => costForMinutes(10, 0)).toThrow(RangeError);
    expect(() => costForMinutes(10, 199.99)).toThrow(RangeError);
    expect(() => costForMinutes(10, Number.NaN)).toThrow(RangeError);
  });
});

describe("maxAffordableMinutes — how long the credit lasts", () => {
  it("matches worked examples at ₹200/hour", () => {
    expect(maxAffordableMinutes(0, RS_200_PER_HOUR)).toBe(0);
    expect(maxAffordableMinutes(332, RS_200_PER_HOUR)).toBe(0);
    expect(maxAffordableMinutes(333, RS_200_PER_HOUR)).toBe(1);
    expect(maxAffordableMinutes(666, RS_200_PER_HOUR)).toBe(1);
    expect(maxAffordableMinutes(667, RS_200_PER_HOUR)).toBe(2);
    expect(maxAffordableMinutes(5_000, RS_200_PER_HOUR)).toBe(15);
    expect(maxAffordableMinutes(20_000, RS_200_PER_HOUR)).toBe(60);
  });

  it("is the largest m with cost(m) <= credit, for every credit and rate tried", () => {
    for (const rate of [100, 101, 150, 5_999, 6_000, 7_777, RS_200_PER_HOUR, 33_333, 1_000_000]) {
      for (let credit = 0; credit <= 3_000; credit += 7) {
        const minutes = maxAffordableMinutes(credit, rate);
        expect(costForMinutes(minutes, rate)).toBeLessThanOrEqual(credit);
        expect(costForMinutes(minutes + 1, rate)).toBeGreaterThan(credit);
      }
    }
  });
});

describe("autoStopAtMs — the server-side stop moment", () => {
  it("is the start plus the affordable whole minutes", () => {
    expect(autoStopAtMs(START, 5_000, RS_200_PER_HOUR)).toBe(START + 15 * MINUTE);
    expect(autoStopAtMs(START, 20_000, RS_200_PER_HOUR)).toBe(START + 60 * MINUTE);
  });

  it("moves later when credit is added during the game", () => {
    const before = autoStopAtMs(START, 5_000, RS_200_PER_HOUR);
    const after = autoStopAtMs(START, 5_000 + 10_000, RS_200_PER_HOUR);
    expect(after - before).toBe(30 * MINUTE);
  });
});

describe("calculateBill", () => {
  it("bills a normal stop per started minute and deducts it from the credit", () => {
    const bill = calculateBill({
      startedAtMs: START,
      nowMs: START + 42 * MINUTE + 10_000,
      creditPaise: 50_000,
      hourlyRatePaise: RS_200_PER_HOUR,
    });
    expect(bill).toEqual({
      endedAtMs: START + 42 * MINUTE + 10_000,
      elapsedSeconds: 42 * 60 + 10,
      billedMinutes: 43,
      amountPaise: 14_333,
      balanceAfterPaise: 35_667,
      creditExhausted: false,
    });
  });

  it("bills one minute for a game stopped immediately", () => {
    const bill = calculateBill({ startedAtMs: START, nowMs: START, creditPaise: 50_000, hourlyRatePaise: RS_200_PER_HOUR });
    expect(bill.billedMinutes).toBe(1);
    expect(bill.amountPaise).toBe(333);
    expect(bill.creditExhausted).toBe(false);
  });

  it("uses the rate locked at the start, whatever it is", () => {
    const input = { startedAtMs: START, nowMs: START + 30 * MINUTE, creditPaise: 100_000 };
    expect(calculateBill({ ...input, hourlyRatePaise: 20_000 }).amountPaise).toBe(10_000);
    expect(calculateBill({ ...input, hourlyRatePaise: 30_000 }).amountPaise).toBe(15_000);
  });

  it("ends the game exactly when the credit runs out", () => {
    // ₹50 at ₹200/hour buys 15 minutes
    const bill = calculateBill({
      startedAtMs: START,
      nowMs: START + 15 * MINUTE,
      creditPaise: 5_000,
      hourlyRatePaise: RS_200_PER_HOUR,
    });
    expect(bill.creditExhausted).toBe(true);
    expect(bill.billedMinutes).toBe(15);
    expect(bill.amountPaise).toBe(5_000);
    expect(bill.balanceAfterPaise).toBe(0);
  });

  it("gives the same bill however late the stop is noticed (browser closed, server down)", () => {
    const base = { startedAtMs: START, creditPaise: 5_000, hourlyRatePaise: RS_200_PER_HOUR };
    const onTime = calculateBill({ ...base, nowMs: START + 15 * MINUTE });
    const fiveSecondsLate = calculateBill({ ...base, nowMs: START + 15 * MINUTE + 5_000 });
    const nextDay = calculateBill({ ...base, nowMs: START + 24 * 60 * MINUTE });
    expect(fiveSecondsLate).toEqual(onTime);
    expect(nextDay).toEqual(onTime);
    expect(nextDay.endedAtMs).toBe(START + 15 * MINUTE);
  });

  it("is not exhausted one second before the stop moment", () => {
    const bill = calculateBill({
      startedAtMs: START,
      nowMs: START + 15 * MINUTE - 1_000,
      creditPaise: 5_000,
      hourlyRatePaise: RS_200_PER_HOUR,
    });
    expect(bill.creditExhausted).toBe(false);
    expect(bill.billedMinutes).toBe(15);
    expect(bill.amountPaise).toBe(5_000);
  });

  it("leaves the unusable remainder in the account", () => {
    // ₹51.00 buys 15 minutes (₹50.00); the 16th minute would need ₹53.33
    const bill = calculateBill({
      startedAtMs: START,
      nowMs: START + 60 * MINUTE,
      creditPaise: 5_100,
      hourlyRatePaise: RS_200_PER_HOUR,
    });
    expect(bill.billedMinutes).toBe(15);
    expect(bill.amountPaise).toBe(5_000);
    expect(bill.balanceAfterPaise).toBe(100);
  });

  it("lets a top-up during the game extend it", () => {
    const base = { startedAtMs: START, nowMs: START + 40 * MINUTE, hourlyRatePaise: RS_200_PER_HOUR };
    expect(calculateBill({ ...base, creditPaise: 5_000 }).creditExhausted).toBe(true);
    const toppedUp = calculateBill({ ...base, creditPaise: 5_000 + 20_000 });
    expect(toppedUp.creditExhausted).toBe(false);
    expect(toppedUp.billedMinutes).toBe(40);
    expect(toppedUp.amountPaise).toBe(13_333);
  });

  it("never takes more than the credit, even if a game somehow started without enough", () => {
    const bill = calculateBill({ startedAtMs: START, nowMs: START + 10 * MINUTE, creditPaise: 100, hourlyRatePaise: RS_200_PER_HOUR });
    expect(bill.amountPaise).toBe(100);
    expect(bill.balanceAfterPaise).toBe(0);
    expect(bill.creditExhausted).toBe(true);
    expect(bill.endedAtMs).toBe(START);
  });

  it("copes with a clock that reads earlier than the start", () => {
    const bill = calculateBill({ startedAtMs: START, nowMs: START - 5_000, creditPaise: 50_000, hourlyRatePaise: RS_200_PER_HOUR });
    expect(bill.endedAtMs).toBe(START);
    expect(bill.billedMinutes).toBe(1);
  });

  it("holds its invariants for thousands of random games", () => {
    const random = makeRandom(147);
    for (let i = 0; i < 5_000; i++) {
      const hourlyRatePaise = LIMITS.minHourlyRatePaise + random(60_000);
      const creditPaise = random(300_000);
      const elapsedMs = random(12 * 60 * MINUTE);
      const bill = calculateBill({ startedAtMs: START, nowMs: START + elapsedMs, creditPaise, hourlyRatePaise });

      expect(Number.isInteger(bill.amountPaise)).toBe(true);
      expect(bill.amountPaise).toBeGreaterThanOrEqual(0);
      expect(bill.amountPaise).toBeLessThanOrEqual(creditPaise);
      expect(bill.balanceAfterPaise).toBe(creditPaise - bill.amountPaise);
      expect(bill.balanceAfterPaise).toBeGreaterThanOrEqual(0);
      expect(bill.endedAtMs).toBeLessThanOrEqual(START + elapsedMs);
      expect(bill.endedAtMs).toBeLessThanOrEqual(autoStopAtMs(START, creditPaise, hourlyRatePaise));
      expect(bill.billedMinutes).toBeGreaterThanOrEqual(1);
      if (maxAffordableMinutes(creditPaise, hourlyRatePaise) >= 1) {
        // When at least a minute is affordable the bill is the plain per-minute price.
        expect(bill.amountPaise).toBe(costForMinutes(bill.billedMinutes, hourlyRatePaise));
      }
    }
  });

  it("rejects invalid money values", () => {
    const base = { startedAtMs: START, nowMs: START + MINUTE };
    expect(() => calculateBill({ ...base, creditPaise: 10.5, hourlyRatePaise: RS_200_PER_HOUR })).toThrow(RangeError);
    expect(() => calculateBill({ ...base, creditPaise: -1, hourlyRatePaise: RS_200_PER_HOUR })).toThrow(RangeError);
    expect(() => calculateBill({ ...base, creditPaise: 100, hourlyRatePaise: 0 })).toThrow(RangeError);
    expect(() => calculateBill({ startedAtMs: Number.NaN, nowMs: START, creditPaise: 100, hourlyRatePaise: 100 })).toThrow(RangeError);
  });
});

describe("chargeSoFar — running total shown on screen", () => {
  it("matches what stopping now would cost", () => {
    expect(chargeSoFar(0, RS_200_PER_HOUR, 50_000)).toBe(333);
    expect(chargeSoFar(61, RS_200_PER_HOUR, 50_000)).toBe(667);
    expect(chargeSoFar(3_600, RS_200_PER_HOUR, 50_000)).toBe(20_000);
  });

  it("never shows more than the credit", () => {
    expect(chargeSoFar(7_200, RS_200_PER_HOUR, 5_000)).toBe(5_000);
  });
});

describe("minimum balance to start", () => {
  it("requires the club minimum", () => {
    expect(requiredBalanceToStart(5_000, RS_200_PER_HOUR)).toBe(5_000);
    expect(canStartGame(4_999, 5_000, RS_200_PER_HOUR)).toBe(false);
    expect(canStartGame(5_000, 5_000, RS_200_PER_HOUR)).toBe(true);
  });

  it("still requires one minute of play when the minimum is zero", () => {
    expect(requiredBalanceToStart(0, RS_200_PER_HOUR)).toBe(333);
    expect(canStartGame(0, 0, RS_200_PER_HOUR)).toBe(false);
    expect(canStartGame(332, 0, RS_200_PER_HOUR)).toBe(false);
    expect(canStartGame(333, 0, RS_200_PER_HOUR)).toBe(true);
  });

  it("guarantees that anyone allowed to start can afford the first minute", () => {
    for (const rate of [100, 7_777, RS_200_PER_HOUR, 1_000_000]) {
      for (const minimum of [0, 1, 500, 5_000]) {
        const required = requiredBalanceToStart(minimum, rate);
        expect(maxAffordableMinutes(required, rate)).toBeGreaterThanOrEqual(1);
      }
    }
  });
});

describe("checkTopUp", () => {
  it("accepts a normal top-up and returns the new balance", () => {
    expect(checkTopUp(50_000, 1_250)).toEqual({ ok: true, balanceAfterPaise: 51_250 });
  });

  it("rejects amounts outside the limits", () => {
    expect(checkTopUp(0, 0)).toEqual({ ok: false, code: "too_small" });
    expect(checkTopUp(-500, 1_000)).toEqual({ ok: false, code: "too_small" });
    expect(checkTopUp(LIMITS.minTopUpPaise - 1, 0)).toEqual({ ok: false, code: "too_small" });
    expect(checkTopUp(LIMITS.maxTopUpPaise + 1, 0)).toEqual({ ok: false, code: "too_large" });
    expect(checkTopUp(LIMITS.maxTopUpPaise, LIMITS.maxBalancePaise - 1)).toEqual({ ok: false, code: "balance_limit" });
  });

  it("rejects fractional paise", () => {
    expect(checkTopUp(100.5, 0)).toEqual({ ok: false, code: "invalid_amount" });
    expect(checkTopUp(Number.NaN, 0)).toEqual({ ok: false, code: "invalid_amount" });
  });
});

describe("settings validation", () => {
  it("accepts sensible rates and minimum balances only", () => {
    expect(isValidHourlyRate(RS_200_PER_HOUR)).toBe(true);
    expect(isValidHourlyRate(LIMITS.minHourlyRatePaise - 1)).toBe(false);
    expect(isValidHourlyRate(LIMITS.maxHourlyRatePaise + 1)).toBe(false);
    expect(isValidHourlyRate(200.5)).toBe(false);
    expect(isValidMinBalance(0)).toBe(true);
    expect(isValidMinBalance(5_000)).toBe(true);
    expect(isValidMinBalance(-1)).toBe(false);
    expect(isValidMinBalance(LIMITS.maxMinBalancePaise + 1)).toBe(false);
  });
});
