/**
 * Billing rules — pure functions, integer paise only, no I/O.
 *
 * 1. A game is billed per minute. Every started minute counts and the
 *    minimum is one minute.
 * 2. N minutes cost N × hourlyRate ÷ 60, rounded half-up to a whole paisa,
 *    so 60 minutes always cost exactly the hourly rate.
 * 3. A game can never cost more than the member's credit. The last minute
 *    the member can afford fixes the exact moment the game must end
 *    (`autoStopAtMs`). Bills are clamped to that moment, so it does not
 *    matter how late the stop is noticed (closed browser, server restart…).
 */

export const LIMITS = {
  /** ₹1 per hour */
  minHourlyRatePaise: 100,
  /** ₹10,000 per hour */
  maxHourlyRatePaise: 1_000_000,
  /** ₹10,000 */
  maxMinBalancePaise: 1_000_000,
  /** ₹1 */
  minTopUpPaise: 100,
  /** ₹1,00,000 in one top-up */
  maxTopUpPaise: 10_000_000,
  /** ₹10,00,000 held by one member */
  maxBalancePaise: 100_000_000,
} as const;

function assertInteger(value: number, name: string, min: number): void {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new RangeError(`${name} must be an integer >= ${min} (got ${String(value)})`);
  }
}

/** Integer division for non-negative integers — no floating point involved. */
function intDiv(numerator: number, denominator: number): number {
  return (numerator - (numerator % denominator)) / denominator;
}

/** Minutes billed for an elapsed time: every started minute counts, minimum one. */
export function billableMinutes(elapsedSeconds: number): number {
  assertInteger(elapsedSeconds, "elapsedSeconds", 0);
  return Math.max(1, intDiv(elapsedSeconds + 59, 60));
}

/** Price in paise of `minutes` at `hourlyRatePaise`, rounded half-up to a whole paisa. */
export function costForMinutes(minutes: number, hourlyRatePaise: number): number {
  assertInteger(minutes, "minutes", 0);
  assertInteger(hourlyRatePaise, "hourlyRatePaise", 1);
  const scaled = minutes * hourlyRatePaise + 30;
  if (!Number.isSafeInteger(scaled)) {
    throw new RangeError("minutes × hourlyRatePaise is too large");
  }
  return intDiv(scaled, 60);
}

/**
 * The largest whole number of minutes whose price does not exceed the credit.
 *
 *   cost(m) <= credit
 *   ⇔ floor((m·rate + 30) / 60) <= credit
 *   ⇔ m·rate + 30 < 60·(credit + 1)
 *   ⇔ m <= floor((60·credit + 29) / rate)
 */
export function maxAffordableMinutes(creditPaise: number, hourlyRatePaise: number): number {
  assertInteger(creditPaise, "creditPaise", 0);
  assertInteger(hourlyRatePaise, "hourlyRatePaise", 1);
  return intDiv(60 * creditPaise + 29, hourlyRatePaise);
}

/** The instant (epoch ms) a running game must end because the credit is used up. */
export function autoStopAtMs(startedAtMs: number, creditPaise: number, hourlyRatePaise: number): number {
  return startedAtMs + maxAffordableMinutes(creditPaise, hourlyRatePaise) * 60_000;
}

export interface BillInput {
  startedAtMs: number;
  /** Server time at which the stop is being processed. */
  nowMs: number;
  /** The member's credit right now (top-ups during the game count). */
  creditPaise: number;
  /** The rate locked in when the game started. */
  hourlyRatePaise: number;
}

export interface Bill {
  /** When the game counts as ended — never later than the auto-stop moment. */
  endedAtMs: number;
  elapsedSeconds: number;
  billedMinutes: number;
  /** What is deducted. Never more than the member's credit. */
  amountPaise: number;
  balanceAfterPaise: number;
  /** True when the game reached the auto-stop moment. */
  creditExhausted: boolean;
}

/** The bill for stopping a game now. */
export function calculateBill({ startedAtMs, nowMs, creditPaise, hourlyRatePaise }: BillInput): Bill {
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(nowMs)) {
    throw new RangeError("startedAtMs and nowMs must be finite numbers");
  }
  const deadlineMs = autoStopAtMs(startedAtMs, creditPaise, hourlyRatePaise);
  const creditExhausted = nowMs >= deadlineMs;
  const endedAtMs = Math.max(startedAtMs, Math.min(nowMs, deadlineMs));
  const elapsedSeconds = Math.floor((endedAtMs - startedAtMs) / 1000);
  const billedMinutes = billableMinutes(elapsedSeconds);
  const amountPaise = Math.min(costForMinutes(billedMinutes, hourlyRatePaise), creditPaise);
  return {
    endedAtMs,
    elapsedSeconds,
    billedMinutes,
    amountPaise,
    balanceAfterPaise: creditPaise - amountPaise,
    creditExhausted,
  };
}

/** What stopping right now would cost — used for the on-screen running total. */
export function chargeSoFar(elapsedSeconds: number, hourlyRatePaise: number, creditPaise: number): number {
  const seconds = Math.max(0, Math.floor(elapsedSeconds));
  return Math.min(costForMinutes(billableMinutes(seconds), hourlyRatePaise), creditPaise);
}

/** Credit needed to start: the club minimum, and never less than one minute of play. */
export function requiredBalanceToStart(minBalancePaise: number, hourlyRatePaise: number): number {
  assertInteger(minBalancePaise, "minBalancePaise", 0);
  return Math.max(minBalancePaise, costForMinutes(1, hourlyRatePaise), 1);
}

export function canStartGame(creditPaise: number, minBalancePaise: number, hourlyRatePaise: number): boolean {
  assertInteger(creditPaise, "creditPaise", 0);
  return creditPaise >= requiredBalanceToStart(minBalancePaise, hourlyRatePaise);
}

export type TopUpCheck =
  | { ok: true; balanceAfterPaise: number }
  | { ok: false; code: "invalid_amount" | "too_small" | "too_large" | "balance_limit" };

/** Validates a credit top-up against the club limits. */
export function checkTopUp(amountPaise: number, currentCreditPaise: number): TopUpCheck {
  if (!Number.isSafeInteger(amountPaise) || !Number.isSafeInteger(currentCreditPaise) || currentCreditPaise < 0) {
    return { ok: false, code: "invalid_amount" };
  }
  if (amountPaise < LIMITS.minTopUpPaise) return { ok: false, code: "too_small" };
  if (amountPaise > LIMITS.maxTopUpPaise) return { ok: false, code: "too_large" };
  const balanceAfterPaise = currentCreditPaise + amountPaise;
  if (balanceAfterPaise > LIMITS.maxBalancePaise) return { ok: false, code: "balance_limit" };
  return { ok: true, balanceAfterPaise };
}

export function isValidHourlyRate(paise: number): boolean {
  return Number.isSafeInteger(paise) && paise >= LIMITS.minHourlyRatePaise && paise <= LIMITS.maxHourlyRatePaise;
}

export function isValidMinBalance(paise: number): boolean {
  return Number.isSafeInteger(paise) && paise >= 0 && paise <= LIMITS.maxMinBalancePaise;
}
