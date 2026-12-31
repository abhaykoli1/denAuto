import { embeddingAllowed } from "@/lib/config";

/**
 * Cookie policy in one place.
 *
 * - Always HttpOnly, Path=/, host-only.
 * - Over HTTPS: Secure, and the name carries the `__Host-` prefix so no
 *   sibling sub-domain can plant or overwrite it.
 * - SameSite=Lax by default. Only when ALLOW_EMBEDDING=true *and* the page
 *   is really being shown inside another site's frame do cookies switch to
 *   SameSite=None; Partitioned, which is the only form browsers accept there.
 */

export type CookieKind = "member" | "owner" | "csrf";

export interface CookieContext {
  secure: boolean;
  embedded: boolean;
}

const FRAME_DESTINATIONS = new Set(["iframe", "frame", "embed", "object", "fencedframe"]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function firstValue(value: string | null): string {
  return (value ?? "").split(",")[0].trim().toLowerCase();
}

function requestHostName(headers: Headers): string {
  const host = firstValue(headers.get("x-forwarded-host")) || firstValue(headers.get("host"));
  return host.replace(/:\d+$/, "");
}

/** Did the browser reach us over HTTPS? `COOKIE_SECURE=true|false` overrides detection. */
export function isSecureRequest(headers: Headers): boolean {
  const forced = process.env.COOKIE_SECURE;
  if (forced === "true") return true;
  if (forced === "false") return false;
  if (firstValue(headers.get("x-forwarded-proto")) === "https") return true;
  if (LOOPBACK_HOSTS.has(requestHostName(headers))) return false;
  // Behind a proxy that does not forward the protocol: browsers send Fetch
  // Metadata headers only to HTTPS origins, and an https Origin is conclusive.
  if (headers.has("sec-fetch-site")) return true;
  return firstValue(headers.get("origin")).startsWith("https://");
}

export function cookieContext(headers: Headers): CookieContext {
  const secure = isSecureRequest(headers);
  const embedded =
    secure && embeddingAllowed() && FRAME_DESTINATIONS.has(firstValue(headers.get("sec-fetch-dest")));
  return { secure, embedded };
}

export function cookieName(kind: CookieKind, context: CookieContext): string {
  return `${context.secure ? "__Host-" : ""}sc_${kind}`;
}

/** Serialises a Set-Cookie header. Values must already be cookie-safe (we only store base64url). */
export function buildCookie(name: string, value: string, context: CookieContext, maxAgeSeconds: number): string {
  const parts = [`${name}=${value}`, "Path=/", "HttpOnly", `Max-Age=${maxAgeSeconds}`];
  if (context.secure) parts.push("Secure");
  if (context.embedded) parts.push("SameSite=None", "Partitioned");
  else parts.push("SameSite=Lax");
  return parts.join("; ");
}

/** Set-Cookie headers that delete a cookie in every form it may have been set. */
export function expireCookie(name: string, context: CookieContext): string[] {
  const base = [`${name}=`, "Path=/", "HttpOnly", "Max-Age=0", "Expires=Thu, 01 Jan 1970 00:00:00 GMT"];
  const headers = [[...base, ...(context.secure ? ["Secure"] : []), "SameSite=Lax"].join("; ")];
  if (context.secure && embeddingAllowed()) {
    headers.push([...base, "Secure", "SameSite=None", "Partitioned"].join("; "));
  }
  return headers;
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const pair of header.split(";")) {
    const index = pair.indexOf("=");
    if (index < 1) continue;
    const key = pair.slice(0, index).trim();
    if (key && !(key in out)) out[key] = pair.slice(index + 1).trim();
  }
  return out;
}
