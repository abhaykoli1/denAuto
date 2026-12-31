import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookieContext, cookieName, parseCookies } from "./cookies";

/**
 * CSRF protection for every state-changing request, in three layers:
 *
 * 1. Signed double-submit token. `src/proxy.ts` gives each browser a random
 *    HttpOnly seed cookie. Every form carries HMAC(SESSION_SECRET, seed +
 *    login-session binding) in a hidden field (or the X-CSRF-Token header
 *    for dashboard API calls). Another site can neither read the cookie nor
 *    forge the HMAC.
 * 2. The request must come from our own origin (Fetch Metadata, falling
 *    back to comparing Origin with Host).
 * 3. Session cookies are SameSite=Lax.
 */

export { CSRF_FIELD, CSRF_HEADER, CSRF_SEED_HEADER } from "./constants";
/** Binding used for forms shown before login. */
export const ANONYMOUS = "anon";

const globalForSecret = globalThis as typeof globalThis & { __snookerClubEphemeralSecret?: string };

function signingSecret(): string {
  const configured = process.env.SESSION_SECRET;
  if (configured && configured.length >= 32) return configured;
  if (!globalForSecret.__snookerClubEphemeralSecret) {
    globalForSecret.__snookerClubEphemeralSecret = randomBytes(32).toString("hex");
    console.warn(
      "[security] SESSION_SECRET is missing or shorter than 32 characters. Using a temporary secret: " +
        "open forms stop working after every restart. Set SESSION_SECRET in the environment.",
    );
  }
  return globalForSecret.__snookerClubEphemeralSecret;
}

export function signCsrf(seed: string, binding: string): string {
  return createHmac("sha256", signingSecret()).update(`csrf.v1\n${seed}\n${binding}`).digest("base64url");
}

/** True when the browser says the request was made by our own pages. */
export function isSameOriginRequest(headers: Headers): boolean {
  const fetchSite = headers.get("sec-fetch-site");
  if (fetchSite) return fetchSite === "same-origin";

  const origin = headers.get("origin");
  if (!origin) return true; // Old browser or non-browser client: the token decides.
  if (origin === "null") return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const ourHosts = [headers.get("x-forwarded-host"), headers.get("host")]
    .flatMap((value) => (value ?? "").split(","))
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  return ourHosts.includes(originHost);
}

/** Checks the token sent with a request against the caller's seed cookie. */
export function verifyCsrf(request: Request, submitted: string | null | undefined, binding: string = ANONYMOUS): boolean {
  if (!submitted || submitted.length > 200) return false;
  if (!isSameOriginRequest(request.headers)) return false;
  const context = cookieContext(request.headers);
  const seed = parseCookies(request.headers.get("cookie"))[cookieName("csrf", context)];
  if (!seed) return false;
  const expected = Buffer.from(signCsrf(seed, binding));
  const actual = Buffer.from(submitted);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
