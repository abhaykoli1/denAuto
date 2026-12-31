/**
 * Money helpers. Amounts are integer paise everywhere; rupee strings are
 * only parsed and printed here, and never pass through floating point.
 */

const MINUS = "\u2212";

function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${lastThree}`;
}

function splitPaise(paise: number): { negative: boolean; rupees: string; fraction: string } {
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError(`paise must be an integer (got ${String(paise)})`);
  }
  const abs = Math.abs(paise);
  const fraction = abs % 100;
  return {
    negative: paise < 0,
    rupees: String((abs - fraction) / 100),
    fraction: String(fraction).padStart(2, "0"),
  };
}

/** 125000 → "₹1,250.00" (Indian digit grouping). With `signed`, adds + or −. */
export function formatPaise(paise: number, options: { signed?: boolean } = {}): string {
  const { negative, rupees, fraction } = splitPaise(paise);
  const sign = negative ? MINUS : options.signed && paise > 0 ? "+" : "";
  return `${sign}₹${groupIndian(rupees)}.${fraction}`;
}

/** Like `formatPaise` but drops ".00" — 20000 → "₹200", 20050 → "₹200.50". */
export function formatPaiseShort(paise: number): string {
  const { negative, rupees, fraction } = splitPaise(paise);
  return `${negative ? MINUS : ""}₹${groupIndian(rupees)}${fraction === "00" ? "" : `.${fraction}`}`;
}

/** Value for an <input>: 20000 → "200", 20050 → "200.50". */
export function paiseToInputValue(paise: number): string {
  const { negative, rupees, fraction } = splitPaise(paise);
  return `${negative ? "-" : ""}${rupees}${fraction === "00" ? "" : `.${fraction}`}`;
}

/**
 * Parses what a person types as rupees ("500", "₹1,250.50", "0.5") into paise.
 * Returns null for anything that is not a non-negative amount with at most
 * two decimals.
 */
export function parseRupeesToPaise(input: string): number | null {
  const cleaned = input.trim().replace(/^₹\s*/, "").replace(/,/g, "");
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}
