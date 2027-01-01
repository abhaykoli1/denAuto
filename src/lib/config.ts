/** Club-level configuration. Secrets are only ever read from the environment. */

export const CLUB_NAME = (process.env.NEXT_PUBLIC_CLUB_NAME ?? "").trim() || "Rowdy's Den";

/** Used as a display fallback if the API is briefly unreachable, and mirrored by the backend seed. */
export const DEFAULTS = {
  ratePerMinPaise: 500, // ₹5/min for base players
  extraPlayerRatePerMinPaise: 100, // ₹1/min per extra player
  extraPlayerChargeEnabled: true,
  basePlayers: 2,
  maxPlayers: 6,
  minBalancePaise: 5_000, // ₹50
  lightOffDelaySeconds: 0,
  lightManualHoldMinutes: 15,
  tableNames: ["Table 1", "Table 2", "Table 3", "Table 4", "Table 5", "Table 6"],
} as const;

export const MEMBER_SESSION_SECONDS = 30 * 24 * 60 * 60;
export const OWNER_SESSION_SECONDS = 12 * 60 * 60;

/** Login throttling: attempts allowed per window (enforced by the FastAPI backend). */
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
