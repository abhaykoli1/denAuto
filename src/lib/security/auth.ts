import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { members } from "@/db/schema";
import { cookieContext, cookieName } from "./cookies";
import { ANONYMOUS, CSRF_SEED_HEADER, signCsrf } from "./csrf";
import { findAuthSession, type SessionRole } from "./sessions";

/** Who is making this request? Used by pages and route handlers alike. */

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

async function readSession(role: SessionRole) {
  const context = cookieContext(await headers());
  const token = (await cookies()).get(cookieName(role, context))?.value;
  return findAuthSession(role, token);
}

export const getMemberAuth = cache(async (): Promise<MemberAuth | null> => {
  const session = await readSession("member");
  if (!session?.memberId) return null;
  const [member] = await db
    .select({ id: members.id, name: members.name, phone: members.phone, creditPaise: members.creditPaise })
    .from(members)
    .where(eq(members.id, session.memberId));
  if (!member) return null;
  return { sessionId: session.id, csrfBinding: `member:${session.id}`, member };
});

export const getOwnerAuth = cache(async (): Promise<OwnerAuth | null> => {
  const session = await readSession("owner");
  return session ? { sessionId: session.id, csrfBinding: `owner:${session.id}` } : null;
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
