/** Club-level configuration. Secrets are only ever read from the environment. */

export const CLUB_NAME = (process.env.NEXT_PUBLIC_CLUB_NAME ?? "").trim() || "Snooker Club";

/** Used the first time the app runs against an empty database. */
export const DEFAULTS = {
  hourlyRatePaise: 20_000, // ₹200 per hour
  minBalancePaise: 5_000, // ₹50
  tableNames: ["Table 1", "Table 2", "Table 3", "Table 4", "Table 5", "Table 6"],
} as const;

export const MEMBER_SESSION_SECONDS = 30 * 24 * 60 * 60;
export const OWNER_SESSION_SECONDS = 12 * 60 * 60;

/** Login throttling: attempts allowed per window. */
export const RATE_LIMITS = {
  windowSeconds: 15 * 60,
  perAccount: 5,
  perIp: 30,
  registrationsPerIpPerHour: 10,
} as const;

/**
 * When true the app may be shown inside another site's frame (for example a
 * hosted preview pane) and cookies adapt to that. Leave it off in production:
 * the app then refuses to be framed at all.
 */
export function embeddingAllowed(): boolean {
  return process.env.ALLOW_EMBEDDING === "true";
}
