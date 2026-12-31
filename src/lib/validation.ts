/** Input normalisation shared by the members app and the owner API. Pure. */

/** Accepts "98765 43210", "+91-9876543210", "09876543210" → "9876543210". */
export function normalizePhone(input: string): string | null {
  let digits = input.replace(/[\s\-().]/g, "");
  if (digits.startsWith("+91")) digits = digits.slice(3);
  else if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

/** Trims and collapses whitespace; 2–60 characters, no control characters or angle brackets. */
export function normalizeName(input: string): string | null {
  const name = input.replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 60) return null;
  if (/[<>\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export function isValidPassword(password: string): boolean {
  return password.length >= PASSWORD_MIN_LENGTH && password.length <= PASSWORD_MAX_LENGTH;
}

/** Parses a database id from user input. */
export function parseId(value: unknown): number | null {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d{1,9}$/.test(text)) return null;
  const parsed = Number(text);
  return parsed > 0 ? parsed : null;
}

/** Free-text note: trimmed, single-spaced, capped. Empty becomes null. */
export function cleanNote(input: unknown, maxLength = 120): string | null {
  if (typeof input !== "string") return null;
  const note = input.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength);
  return note.length > 0 ? note : null;
}
