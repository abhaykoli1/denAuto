import { and, asc, eq, sql } from "drizzle-orm";
import { db, type Executor } from "@/db";
import { uniqueViolationOf } from "@/db/errors";
import { members, sessions, tables, transactions } from "@/db/schema";
import { autoStopAtMs, calculateBill, canStartGame, requiredBalanceToStart } from "@/lib/billing";
import { formatMinutes } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import { writeLog } from "./logs";
import { getSettings } from "./settings";

/**
 * Starting, stopping and auto-stopping games.
 *
 * Guarantees:
 * - The timer is the database clock (`started_at`, `now()`); browsers only display it.
 * - A game is charged exactly once. Settlement locks the member row and the
 *   session row, re-checks `status = 'running'` under the lock, and writes the
 *   charge in the same transaction. A unique index on the charge is the backstop.
 * - Every code path that changes a member's credit locks the member row first,
 *   so start, stop, auto-stop and top-up can run concurrently without deadlock.
 */

export type StopReason = "member" | "owner" | "credit_exhausted";

/** Current database time in epoch milliseconds — the single clock used for billing. */
export async function dbNowMs(exec: Executor = db): Promise<number> {
  const result = await exec.execute(sql`select (extract(epoch from now()) * 1000)::float8 as ms`);
  return Math.floor(Number(result.rows[0]?.ms));
}

export type StartGameResult =
  | { ok: true; sessionId: number; alreadyRunning: boolean }
  | { ok: false; code: "member_not_found" | "member_busy" | "table_busy" | "table_unavailable" }
  | { ok: false; code: "low_credit"; requiredPaise: number };

export async function startGame(input: {
  memberId: number;
  tableId: number;
  ip?: string | null;
}): Promise<StartGameResult> {
  // A table whose game has already run out of credit is free: settle those first.
  await sweepExpiredGames();

  try {
    return await db.transaction(async (tx): Promise<StartGameResult> => {
      const [member] = await tx.select().from(members).where(eq(members.id, input.memberId)).for("update");
      if (!member) return { ok: false, code: "member_not_found" };

      const [running] = await tx
        .select({ id: sessions.id, tableId: sessions.tableId })
        .from(sessions)
        .where(and(eq(sessions.memberId, member.id), eq(sessions.status, "running")));
      if (running) {
        // Pressing Start twice on the same table is not an error.
        return running.tableId === input.tableId
          ? { ok: true, sessionId: running.id, alreadyRunning: true }
          : { ok: false, code: "member_busy" };
      }

      const [table] = await tx.select().from(tables).where(eq(tables.id, input.tableId));
      if (!table || !table.isActive) return { ok: false, code: "table_unavailable" };

      const club = await getSettings(tx);
      if (!canStartGame(member.creditPaise, club.minBalancePaise, club.hourlyRatePaise)) {
        return {
          ok: false,
          code: "low_credit",
          requiredPaise: requiredBalanceToStart(club.minBalancePaise, club.hourlyRatePaise),
        };
      }

      const [occupied] = await tx
        .select({ id: sessions.id })
        .from(sessions)
        .where(and(eq(sessions.tableId, table.id), eq(sessions.status, "running")));
      if (occupied) return { ok: false, code: "table_busy" };

      // `started_at` defaults to the database clock. The partial unique indexes
      // reject the insert if another request took the table in the meantime.
      const [created] = await tx
        .insert(sessions)
        .values({ memberId: member.id, tableId: table.id, ratePaisePerHour: club.hourlyRatePaise })
        .returning({ id: sessions.id });

      await writeLog(tx, {
        actor: "member",
        action: "game.started",
        memberId: member.id,
        message: `${member.name} started a game on ${table.name} at ${formatPaise(club.hourlyRatePaise)}/hour`,
        meta: { sessionId: created.id, tableId: table.id, ratePaisePerHour: club.hourlyRatePaise },
        ip: input.ip,
      });
      return { ok: true, sessionId: created.id, alreadyRunning: false };
    });
  } catch (error) {
    const constraint = uniqueViolationOf(error);
    if (constraint === "sessions_one_running_per_table") return { ok: false, code: "table_busy" };
    if (constraint === "sessions_one_running_per_member") return { ok: false, code: "member_busy" };
    throw error;
  }
}

export type SettleTrigger = { by: "member"; memberId: number } | { by: "owner" } | { by: "system" };

export interface SettledBill {
  sessionId: number;
  memberId: number;
  memberName: string;
  tableName: string;
  billedMinutes: number;
  amountPaise: number;
  balanceAfterPaise: number;
  reason: StopReason;
  endedAt: Date;
}

export type SettleResult =
  /** This call ended the game and charged it. */
  | { status: "settled"; bill: SettledBill }
  /** The game had already been ended and charged — nothing was charged now. */
  | { status: "already_settled"; sessionId: number }
  /** System sweep only: the member still has credit, the game goes on. */
  | { status: "not_due" }
  | { status: "not_found" };

/**
 * Ends a game and charges it — once. Safe to call any number of times, from
 * any number of requests at once: only the first call that finds the game
 * running bills it, every other call gets `already_settled`.
 */
export async function settleGame(sessionId: number, trigger: SettleTrigger, ip?: string | null): Promise<SettleResult> {
  return db.transaction(async (tx): Promise<SettleResult> => {
    const [peek] = await tx
      .select({ memberId: sessions.memberId, tableId: sessions.tableId })
      .from(sessions)
      .where(eq(sessions.id, sessionId));
    if (!peek) return { status: "not_found" };
    if (trigger.by === "member" && trigger.memberId !== peek.memberId) return { status: "not_found" };

    // Lock order: member, then session (same as start and top-up).
    const [member] = await tx.select().from(members).where(eq(members.id, peek.memberId)).for("update");
    const [session] = await tx.select().from(sessions).where(eq(sessions.id, sessionId)).for("update");
    if (!member || !session) return { status: "not_found" };
    if (session.status !== "running") return { status: "already_settled", sessionId };

    const bill = calculateBill({
      startedAtMs: session.startedAt.getTime(),
      nowMs: await dbNowMs(tx),
      creditPaise: member.creditPaise,
      hourlyRatePaise: session.ratePaisePerHour,
    });
    if (trigger.by === "system" && !bill.creditExhausted) return { status: "not_due" };

    const reason: StopReason = bill.creditExhausted ? "credit_exhausted" : trigger.by === "owner" ? "owner" : "member";
    const endedAt = new Date(bill.endedAtMs);

    const closed = await tx
      .update(sessions)
      .set({
        status: "completed",
        endedAt,
        billedMinutes: bill.billedMinutes,
        amountPaise: bill.amountPaise,
        stopReason: reason,
      })
      .where(and(eq(sessions.id, sessionId), eq(sessions.status, "running")))
      .returning({ id: sessions.id });
    if (closed.length !== 1) throw new Error(`Game #${sessionId} changed while it was locked`);

    await tx.update(members).set({ creditPaise: bill.balanceAfterPaise }).where(eq(members.id, member.id));
    await tx.insert(transactions).values({
      memberId: member.id,
      type: "charge",
      amountPaise: bill.amountPaise === 0 ? 0 : -bill.amountPaise,
      balanceAfterPaise: bill.balanceAfterPaise,
      sessionId,
    });

    const [table] = await tx.select({ name: tables.name }).from(tables).where(eq(tables.id, peek.tableId));
    const tableName = table?.name ?? "a table";
    const summary = `${formatMinutes(bill.billedMinutes)}, ${formatPaise(bill.amountPaise)}`;
    const message =
      reason === "credit_exhausted"
        ? `Game on ${tableName} stopped automatically — ${member.name}'s credit ran out (${summary})`
        : reason === "owner"
          ? `Owner stopped ${member.name}'s game on ${tableName} (${summary})`
          : `${member.name} stopped the game on ${tableName} (${summary})`;
    await writeLog(tx, {
      actor: reason === "credit_exhausted" ? "system" : reason,
      action: reason === "credit_exhausted" ? "game.auto_stopped" : "game.stopped",
      memberId: member.id,
      message,
      meta: {
        sessionId,
        billedMinutes: bill.billedMinutes,
        amountPaise: bill.amountPaise,
        balanceAfterPaise: bill.balanceAfterPaise,
      },
      ip,
    });

    return {
      status: "settled",
      bill: {
        sessionId,
        memberId: member.id,
        memberName: member.name,
        tableName,
        billedMinutes: bill.billedMinutes,
        amountPaise: bill.amountPaise,
        balanceAfterPaise: bill.balanceAfterPaise,
        reason,
        endedAt,
      },
    };
  });
}

/**
 * Ends every running game whose member has run out of credit. Called by the
 * background job every few seconds and before any page shows live data, so
 * it works with every browser closed. Games are closed at their exact
 * run-out moment, not at the time this function happens to run.
 */
export async function sweepExpiredGames(): Promise<number> {
  const running = await db
    .select({
      id: sessions.id,
      startedAt: sessions.startedAt,
      ratePaisePerHour: sessions.ratePaisePerHour,
      creditPaise: members.creditPaise,
    })
    .from(sessions)
    .innerJoin(members, eq(members.id, sessions.memberId))
    .where(eq(sessions.status, "running"));
  if (running.length === 0) return 0;

  const nowMs = await dbNowMs();
  let stopped = 0;
  for (const game of running) {
    if (nowMs < autoStopAtMs(game.startedAt.getTime(), game.creditPaise, game.ratePaisePerHour)) continue;
    try {
      const result = await settleGame(game.id, { by: "system" });
      if (result.status === "settled") stopped++;
    } catch (error) {
      console.error(`[billing] auto-stop of game #${game.id} failed:`, error instanceof Error ? error.message : error);
    }
  }
  return stopped;
}

export interface LiveGame {
  sessionId: number;
  memberId: number;
  memberName: string;
  memberPhone: string;
  /** ISO timestamps from the server clock. */
  startedAt: string;
  autoStopAt: string;
  ratePaisePerHour: number;
  creditPaise: number;
}

export interface LiveTable {
  id: number;
  name: string;
  isActive: boolean;
  game: LiveGame | null;
}

/** Every table with the game running on it, if any. Contains member details — owner use only. */
export async function listTablesWithGames(): Promise<LiveTable[]> {
  const rows = await db
    .select({
      id: tables.id,
      name: tables.name,
      isActive: tables.isActive,
      sessionId: sessions.id,
      startedAt: sessions.startedAt,
      ratePaisePerHour: sessions.ratePaisePerHour,
      memberId: members.id,
      memberName: members.name,
      memberPhone: members.phone,
      creditPaise: members.creditPaise,
    })
    .from(tables)
    .leftJoin(sessions, and(eq(sessions.tableId, tables.id), eq(sessions.status, "running")))
    .leftJoin(members, eq(members.id, sessions.memberId))
    .orderBy(asc(tables.position), asc(tables.id));

  return rows.map((row) => {
    const hasGame =
      row.sessionId !== null &&
      row.startedAt !== null &&
      row.ratePaisePerHour !== null &&
      row.memberId !== null &&
      row.creditPaise !== null;
    return {
      id: row.id,
      name: row.name,
      isActive: row.isActive,
      game: hasGame
        ? {
            sessionId: row.sessionId as number,
            memberId: row.memberId as number,
            memberName: row.memberName ?? "",
            memberPhone: row.memberPhone ?? "",
            startedAt: (row.startedAt as Date).toISOString(),
            autoStopAt: new Date(
              autoStopAtMs((row.startedAt as Date).getTime(), row.creditPaise as number, row.ratePaisePerHour as number),
            ).toISOString(),
            ratePaisePerHour: row.ratePaisePerHour as number,
            creditPaise: row.creditPaise as number,
          }
        : null,
    };
  });
}

export interface MemberRunningGame {
  sessionId: number;
  tableId: number;
  tableName: string;
  startedAt: Date;
  ratePaisePerHour: number;
}

export async function getRunningGameForMember(memberId: number): Promise<MemberRunningGame | null> {
  const [row] = await db
    .select({
      sessionId: sessions.id,
      tableId: sessions.tableId,
      tableName: tables.name,
      startedAt: sessions.startedAt,
      ratePaisePerHour: sessions.ratePaisePerHour,
    })
    .from(sessions)
    .innerJoin(tables, eq(tables.id, sessions.tableId))
    .where(and(eq(sessions.memberId, memberId), eq(sessions.status, "running")));
  return row ?? null;
}

export type MemberStopResult =
  | { status: "stopped"; sessionId: number }
  | { status: "already_stopped"; sessionId: number }
  | { status: "no_game" };

/**
 * Stop pressed by a member. `sessionIdHint` is the game the button was shown
 * for, so a double tap (or a tap just after an auto-stop) still lands on the bill.
 */
export async function stopGameForMember(
  memberId: number,
  sessionIdHint: number | null,
  ip?: string | null,
): Promise<MemberStopResult> {
  const running = await getRunningGameForMember(memberId);
  const sessionId = running?.sessionId ?? sessionIdHint;
  if (!sessionId) return { status: "no_game" };

  const result = await settleGame(sessionId, { by: "member", memberId }, ip);
  if (result.status === "settled") return { status: "stopped", sessionId };
  if (result.status === "already_settled") return { status: "already_stopped", sessionId };
  return { status: "no_game" };
}
