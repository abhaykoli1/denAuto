import { NextResponse, type NextRequest } from "next/server";
import { embeddingAllowed } from "@/lib/config";
import { CSRF_SEED_HEADER } from "@/lib/security/constants";
import { buildCookie, cookieContext, cookieName } from "@/lib/security/cookies";

/**
 * Runs before every page and API request (Next.js 16 "proxy", formerly middleware).
 *
 * 1. Makes sure the browser has a CSRF seed cookie and hands the seed to
 *    server-rendered pages through a request header, so forms can embed their
 *    token even on the very first visit.
 * 2. Adds security headers.
 */

const SEED_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
const SEED_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

function newSeed(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function proxy(request: NextRequest) {
  const context = cookieContext(request.headers);
  const name = cookieName("csrf", context);
  const existing = request.cookies.get(name)?.value;
  const seed = existing && SEED_PATTERN.test(existing) ? existing : newSeed();

  // Always overwrite: a client can never choose the seed our pages sign with.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(CSRF_SEED_HEADER, seed);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  if (seed !== existing) {
    response.headers.append("Set-Cookie", buildCookie(name, seed, context, SEED_MAX_AGE_SECONDS));
  }

  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (context.secure) response.headers.set("Strict-Transport-Security", "max-age=31536000");
  if (!embeddingAllowed()) {
    response.headers.set("X-Frame-Options", "DENY");
    response.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
