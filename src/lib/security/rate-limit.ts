import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { authSessions, loginAttempts, logs } from "@/db/schema";

/**
 * Database-backed attempt limiter (survives restarts, shared by all
 * instances). Each allowed attempt is recorded *before* the password is
 * checked, so a burst of parallel requests cannot slip past the limit.
 */

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

async function countRecent(bucket: string, windowSeconds: number): Promise<{ attempts: number; retryAfterSeconds: number }> {
  const window = sql`(${windowSeconds}::int * interval '1 second')`;
  const [row] = await db
    .select({
      attempts: sql<number>`count(*)::int`,
      retryAfterSeconds: sql<number>`coalesce(ceil(extract(epoch from (min(${loginAttempts.createdAt}) + ${window} - now()))), 0)::int`,
    })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.bucket, bucket), gt(loginAttempts.createdAt, sql`now() - ${window}`)));
  return { attempts: row?.attempts ?? 0, retryAfterSeconds: Math.max(1, row?.retryAfterSeconds ?? 1) };
}

/** Records one attempt in `bucket` and reports whether it is within `limit` per window. */
export async function consumeAttempt(bucket: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
  const before = await countRecent(bucket, windowSeconds);
  if (before.attempts >= limit) return { allowed: false, retryAfterSeconds: before.retryAfterSeconds };

  await db.insert(loginAttempts).values({ bucket });
  const after = await countRecent(bucket, windowSeconds);
  if (after.attempts > limit) return { allowed: false, retryAfterSeconds: after.retryAfterSeconds };
  return { allowed: true, retryAfterSeconds: 0 };
}

/** Forgets earlier attempts for an account after a successful login. */
export async function clearAttempts(bucket: string): Promise<void> {
  await db.delete(loginAttempts).where(eq(loginAttempts.bucket, bucket));
}

/** Writes one "blocked" line to the activity log per bucket per window, not one per request. */
export async function logRateLimited(bucket: string, description: string, ip: string | null, windowSeconds: number): Promise<void> {
  try {
    const [recent] = await db
      .select({ id: logs.id })
      .from(logs)
      .where(
        and(
          eq(logs.action, "security.rate_limited"),
          sql`${logs.meta}->>'bucket' = ${bucket}`,
          gt(logs.createdAt, sql`now() - (${windowSeconds}::int * interval '1 second')`),
        ),
      )
      .limit(1);
    if (recent) return;
    await db.insert(logs).values({
      actor: "system",
      action: "security.rate_limited",
      message: description,
      meta: { bucket },
      ip,
    });
  } catch (error) {
    console.error("[security] could not log rate limit:", error instanceof Error ? error.message : error);
  }
}

/** Housekeeping run by the background job. */
export async function pruneSecurityTables(): Promise<void> {
  await db.delete(loginAttempts).where(lt(loginAttempts.createdAt, sql`now() - interval '1 day'`));
  await db.delete(authSessions).where(lt(authSessions.expiresAt, sql`now()`));
}
