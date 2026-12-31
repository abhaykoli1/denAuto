/**
 * Time formatting. Everything is shown in the club's time zone and built
 * from `formatToParts`, so the server and every browser print identical text.
 */

function resolveTimeZone(): string {
  const configured = process.env.NEXT_PUBLIC_CLUB_TIMEZONE?.trim();
  if (configured) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: configured });
      return configured;
    } catch {
      console.warn(`[config] Unknown NEXT_PUBLIC_CLUB_TIMEZONE "${configured}", using Asia/Kolkata`);
    }
  }
  return "Asia/Kolkata";
}

export const CLUB_TIME_ZONE = resolveTimeZone();

const partsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: CLUB_TIME_ZONE,
  year: "numeric",
  month: "short",
  day: "numeric",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

interface DateParts {
  year: string;
  month: string;
  day: string;
  weekday: string;
  hour: string;
  minute: string;
  dayPeriod: string;
}

function toParts(value: Date | string | number): DateParts {
  const date = value instanceof Date ? value : new Date(value);
  const out: Record<string, string> = {};
  for (const part of partsFormatter.formatToParts(date)) out[part.type] = part.value;
  return {
    year: out.year ?? "",
    month: out.month ?? "",
    day: out.day ?? "",
    weekday: out.weekday ?? "",
    hour: out.hour ?? "",
    minute: out.minute ?? "",
    dayPeriod: (out.dayPeriod ?? "").toLowerCase(),
  };
}

/** "9:42 pm" */
export function formatTime(value: Date | string | number): string {
  const p = toParts(value);
  return `${p.hour}:${p.minute} ${p.dayPeriod}`;
}

/** "12 Mar 2026" */
export function formatDate(value: Date | string | number): string {
  const p = toParts(value);
  return `${p.day} ${p.month} ${p.year}`;
}

/** "12 Mar, 9:42 pm" */
export function formatDateTime(value: Date | string | number): string {
  const p = toParts(value);
  return `${p.day} ${p.month}, ${p.hour}:${p.minute} ${p.dayPeriod}`;
}

/** "Thu 12" — for chart axes. */
export function formatWeekday(value: Date | string | number): string {
  return toParts(value).weekday;
}

/** 5021 seconds → "01:23:41" */
export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h, m, s].map((n) => String(n).padStart(2, "0")).join(":");
}

/** 75 → "1 h 15 min" */
export function formatMinutes(minutes: number): string {
  const total = Math.max(0, Math.floor(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h} h`;
  return `${h} h ${m} min`;
}

/** "9876543210" → "98765 43210" */
export function formatPhone(phone: string): string {
  return phone.length === 10 ? `${phone.slice(0, 5)}\u00a0${phone.slice(5)}` : phone;
}
