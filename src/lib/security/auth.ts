import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { apiJson } from "@/lib/api/client";
import { DEFAULTS } from "@/lib/config";
import { ANONYMOUS, CSRF_SEED_HEADER, signCsrf } from "./csrf";

/**
 * Who is making this request? Sessions live in MongoDB and are verified by
 * the FastAPI backend; this module forwards the visitor's cookies to it and
 * keeps the CSRF-token helper (the seed cookie is still issued here by
 * src/proxy.ts, and FastAPI verifies tokens signed with the same secret).
 */

export interface MemberAuth {
  sessionId: number;
  /** Ties CSRF tokens to this login session. */
  csrfBinding: string;
  member: { id: number; name: string; phone: string; creditPaise: number };
}

export interface OwnerAuth {
  sessionId: number;
  csrfBinding: string;
}

interface MemberMeResponse {
  sessionId: number;
  member: { id: number; name: string; phone: string; creditPaise: number };
}

export const getMemberAuth = cache(async (): Promise<MemberAuth | null> => {
  const data = await apiJson<MemberMeResponse>("/api/auth/member/me");
  if (!data?.member) return null;
  return { sessionId: data.sessionId, csrfBinding: `member:${data.sessionId}`, member: data.member };
});

export const getOwnerAuth = cache(async (): Promise<OwnerAuth | null> => {
  const data = await apiJson<{ sessionId: number }>("/api/auth/owner/me");
  return data ? { sessionId: data.sessionId, csrfBinding: `owner:${data.sessionId}` } : null;
});

/** For pages: sends visitors who are not logged in to the login screen. */
export async function requireMember(): Promise<MemberAuth> {
  const auth = await getMemberAuth();
  if (!auth) redirect("/members/login");
  return auth;
}

export async function requireOwner(): Promise<OwnerAuth> {
  const auth = await getOwnerAuth();
  if (!auth) redirect("/owner/login");
  return auth;
}

/** CSRF token to embed in a server-rendered form. */
export async function csrfToken(binding: string = ANONYMOUS): Promise<string> {
  const seed = (await headers()).get(CSRF_SEED_HEADER);
  return seed ? signCsrf(seed, binding) : "";
}

/** Fallback club settings if the API is momentarily unreachable (pages still render). */
export function fallbackSettings() {
  return {
    ratePerMinPaise: DEFAULTS.ratePerMinPaise,
    hourlyRatePaise: DEFAULTS.ratePerMinPaise * 60,
    extraPlayerRatePerMinPaise: DEFAULTS.extraPlayerRatePerMinPaise,
    extraPlayerChargeEnabled: DEFAULTS.extraPlayerChargeEnabled,
    basePlayers: DEFAULTS.basePlayers,
    maxPlayers: DEFAULTS.maxPlayers,
    minBalancePaise: DEFAULTS.minBalancePaise,
    lightOffDelaySeconds: DEFAULTS.lightOffDelaySeconds,
    lightManualHoldMinutes: DEFAULTS.lightManualHoldMinutes,
  };
}
