import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { authSessions } from "@/db/schema";

/**
 * Server-side login sessions. The cookie holds 256 random bits; the database
 * stores only their SHA-256 hash, so a leaked table cannot be replayed.
 * Logging out deletes the row, which ends the session immediately.
 */

export type SessionRole = "member" | "owner";

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Creates a session and returns the secret token to put in the cookie. */
export async function createAuthSession(role: SessionRole, memberId: number | null, ttlSeconds: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.insert(authSessions).values({
    tokenHash: hashSessionToken(token),
    role,
    memberId,
    expiresAt: sql`now() + (${ttlSeconds}::int * interval '1 second')`,
  });
  return token;
}

export async function findAuthSession(
  role: SessionRole,
  token: string | undefined,
): Promise<{ id: number; memberId: number | null } | null> {
  if (!token || token.length < 20 || token.length > 200) return null;
  const [row] = await db
    .select({ id: authSessions.id, memberId: authSessions.memberId })
    .from(authSessions)
    .where(
      and(
        eq(authSessions.tokenHash, hashSessionToken(token)),
        eq(authSessions.role, role),
        gt(authSessions.expiresAt, sql`now()`),
      ),
    );
  return row ?? null;
}

export async function revokeAuthSession(sessionId: number): Promise<void> {
  await db.delete(authSessions).where(eq(authSessions.id, sessionId));
}

/** Signs a member out everywhere (used when the owner resets their password). */
export async function revokeMemberSessions(memberId: number): Promise<void> {
  await db.delete(authSessions).where(and(eq(authSessions.role, "member"), eq(authSessions.memberId, memberId)));
}

/** Signs a member out on every device except the one they are using now. */
export async function revokeOtherMemberSessions(memberId: number, keepSessionId: number): Promise<void> {
  await db
    .delete(authSessions)
    .where(and(eq(authSessions.role, "member"), eq(authSessions.memberId, memberId), ne(authSessions.id, keepSessionId)));
}
