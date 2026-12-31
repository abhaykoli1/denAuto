import { db, type Executor } from "@/db";
import { logs } from "@/db/schema";

export interface LogInput {
  actor: "member" | "owner" | "system";
  /** Machine-readable event name, e.g. "game.started". */
  action: string;
  /** Human-readable line shown on the owner dashboard. */
  message: string;
  memberId?: number | null;
  meta?: Record<string, unknown>;
  ip?: string | null;
}

/** Writes an activity log line, inside the caller's transaction when given one. */
export async function writeLog(exec: Executor, entry: LogInput): Promise<void> {
  await exec.insert(logs).values({
    actor: entry.actor,
    action: entry.action,
    message: entry.message.slice(0, 500),
    memberId: entry.memberId ?? null,
    meta: entry.meta ?? null,
    ip: entry.ip ? entry.ip.slice(0, 64) : null,
  });
}

/** For events outside a transaction: a logging failure must never break the request. */
export async function logEvent(entry: LogInput): Promise<void> {
  try {
    await writeLog(db, entry);
  } catch (error) {
    console.error("[logs] could not write activity log:", error instanceof Error ? error.message : error);
  }
}
