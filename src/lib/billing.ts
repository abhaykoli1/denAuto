/**
 * Billing rules — pure functions, integer paise only, no I/O.
 * (Mirror of backend/app/billing.py — keep the two in sync.)
 *
 * Per-minute pricing:
 * - Base rate per minute for up to `basePlayers` players (default 2 at ₹5/min).
 * - Each extra player adds `extraPlayerRatePerMinPaise` (default ₹1/min) when
 *   the extra-player charge is enabled for the table.
 * - A game stores rate *segments*; changing the player count starts a new
 *   segment. Minute k bills at the segment rate active at that minute's start.
 * - Every started minute counts (min 1). A bill never exceeds the member's
 *   credit; the last affordable minute fixes the exact auto-stop moment.
 */

export const LIMITS = {
  minRatePerMinPaise: 1,
  maxRatePerMinPaise: 100_000,
  maxExtraPlayerRatePaise: 100_000,
  maxMinBalancePaise: 1_000_000,
  minTopUpPaise: 100,
  maxTopUpPaise: 10_000_000,
  maxBalancePaise: 100_000_000,
  maxPlayersCap: 20,
} as const;

function assertInteger(value: number, name: string, min: number): void {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new RangeError(`${name} must be an integer >= ${min} (got ${String(value)})`);
  }
}

export function billableMinutes(elapsedSeconds: number): number {
  assertInteger(elapsedSeconds, "elapsedSeconds", 0);
  return Math.max(1, Math.floor((elapsedSeconds + 59) / 60));
}

export interface PricingInput {
  baseRatePerMinPaise: number;
  extraPlayerRatePerMinPaise?: number;
  extraPlayerChargeEnabled?: boolean;
  basePlayers?: number;
}

export function effectiveRatePerMin(pricing: PricingInput, playerCount: number): number {
  assertInteger(pricing.baseRatePerMinPaise, "baseRatePerMinPaise", 1);
  assertInteger(playerCount, "playerCount", 1);
  if (pricing.extraPlayerChargeEnabled === false) return pricing.baseRatePerMinPaise;
  const extra = Math.max(0, playerCount - (pricing.basePlayers ?? 2));
  return pricing.baseRatePerMinPaise + extra * (pricing.extraPlayerRatePerMinPaise ?? 0);
}

export function costForMinutes(minutes: number, ratePerMinPaise: number): number {
  assertInteger(minutes, "minutes", 0);
  assertInteger(ratePerMinPaise, "ratePerMinPaise", 1);
  return minutes * ratePerMinPaise;
}

export function maxAffordableMinutes(creditPaise: number, ratePerMinPaise: number): number {
  assertInteger(creditPaise, "creditPaise", 0);
  assertInteger(ratePerMinPaise, "ratePerMinPaise", 1);
  return Math.floor(creditPaise / ratePerMinPaise);
}

export function requiredBalanceToStart(minBalancePaise: number, ratePerMinPaise: number): number {
  assertInteger(minBalancePaise, "minBalancePaise", 0);
  return Math.max(minBalancePaise, ratePerMinPaise, 1);
}

export function canStartGame(creditPaise: number, minBalancePaise: number, ratePerMinPaise: number): boolean {
  assertInteger(creditPaise, "creditPaise", 0);
  return creditPaise >= requiredBalanceToStart(minBalancePaise, ratePerMinPaise);
}

export interface RateSegment {
  fromAtMs: number;
  playerCount: number;
  ratePerMinPaise: number;
}

export function rateForMinute(segments: RateSegment[], startedAtMs: number, minuteIndex: number): number {
  const minuteStart = startedAtMs + minuteIndex * 60_000;
  let rate = segments[0]?.ratePerMinPaise ?? 0;
  for (const seg of segments) {
    if (seg.fromAtMs <= minuteStart) rate = seg.ratePerMinPaise;
    else break;
  }
  return rate;
}

export function affordableMinutesSegments(segments: RateSegment[], creditPaise: number): number {
  if (segments.length === 0 || segments.every((s) => s.ratePerMinPaise === 0)) return Number.MAX_SAFE_INTEGER;
  let total = 0;
  let n = 0;
  for (;;) {
    const r = rateForMinute(segments, segments[0].fromAtMs, n);
    if (r <= 0) return Number.MAX_SAFE_INTEGER;
    if (total + r > creditPaise) return n;
    total += r;
    n += 1;
    if (n > 100_000) return n;
  }
}

/** Epoch ms when credit (with segment rates from `startedAtMs`) runs out, or null if free. */
export function autoStopAtSegmentsMs(segments: RateSegment[], startedAtMs: number, creditPaise: number): number | null {
  if (segments.length === 0) return null;
  let total = 0;
  let n = 0;
  for (;;) {
    const r = rateForMinute(segments, startedAtMs, n);
    if (r <= 0) return null;
    if (total + r > creditPaise) return startedAtMs + n * 60_000;
    total += r;
    n += 1;
    if (n > 100_000) return startedAtMs + n * 60_000;
  }
}

export interface SegmentBillInput {
  startedAtMs: number;
  nowMs: number;
  creditPaise: number;
  segments: RateSegment[];
  billable?: boolean;
}

export interface Bill {
  endedAtMs: number;
  elapsedSeconds: number;
  billedMinutes: number;
  amountPaise: number;
  balanceAfterPaise: number;
  creditExhausted: boolean;
}

export function calculateBill({ startedAtMs, nowMs, creditPaise, segments, billable = true }: SegmentBillInput): Bill {
  if (!billable) {
    const elapsed = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
    return {
      endedAtMs: nowMs,
      elapsedSeconds: elapsed,
      billedMinutes: billableMinutes(elapsed),
      amountPaise: 0,
      balanceAfterPaise: creditPaise,
      creditExhausted: false,
    };
  }
  const deadline = autoStopAtSegmentsMs(segments, startedAtMs, creditPaise);
  const creditExhausted = deadline !== null && nowMs >= deadline;
  const endedAtMs = Math.max(startedAtMs, deadline !== null ? Math.min(nowMs, deadline) : nowMs);
  const elapsedSeconds = Math.floor((endedAtMs - startedAtMs) / 1000);
  let billed = elapsedSeconds <= 0 ? 1 : billableMinutes(elapsedSeconds);
  const affordable = affordableMinutesSegments(segments, creditPaise);
  if (billed > affordable) billed = affordable;
  let amount = 0;
  for (let k = 0; k < billed; k++) amount += rateForMinute(segments, startedAtMs, k);
  amount = Math.min(amount, creditPaise);
  return { endedAtMs, elapsedSeconds, billedMinutes: billed, amountPaise: amount, balanceAfterPaise: creditPaise - amount, creditExhausted };
}

/** What stopping right now would cost (single fixed rate). */
export function chargeSoFar(elapsedSeconds: number, ratePerMinPaise: number, creditPaise: number): number {
  const seconds = Math.max(0, Math.floor(elapsedSeconds));
  return Math.min(costForMinutes(billableMinutes(seconds), ratePerMinPaise), creditPaise);
}

/** What stopping right now would cost (rate segments). */
export function chargeSoFarSegments(input: SegmentBillInput): number {
  return calculateBill(input).amountPaise;
}

export type TopUpCheck =
  | { ok: true; balanceAfterPaise: number }
  | { ok: false; code: "invalid_amount" | "too_small" | "too_large" | "balance_limit" };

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

export function isValidRatePerMin(paise: number): boolean {
  return Number.isSafeInteger(paise) && paise >= LIMITS.minRatePerMinPaise && paise <= LIMITS.maxRatePerMinPaise;
}

export function isValidExtraRate(paise: number): boolean {
  return Number.isSafeInteger(paise) && paise >= 0 && paise <= LIMITS.maxExtraPlayerRatePaise;
}

export function isValidMinBalance(paise: number): boolean {
  return Number.isSafeInteger(paise) && paise >= 0 && paise <= LIMITS.maxMinBalancePaise;
}
