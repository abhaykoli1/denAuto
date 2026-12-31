/**
 * Integration tests against the real PostgreSQL database (DATABASE_URL).
 * They prove the guarantees that pure unit tests cannot: a game is charged
 * once under concurrency, only one game can run per member and per table,
 * and games stop by themselves when credit runs out.
 *
 * The tests create their own members and tables and delete them afterwards.
 * Skipped automatically when DATABASE_URL is not set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const hasDatabase = Boolean(process.env.DATABASE_URL);

async function loadApp() {
  const [dbModule, schema, errors, games, credit, settingsService, billing, orm] = await Promise.all([
    import("@/db"),
    import("@/db/schema"),
    import("@/db/errors"),
    import("@/lib/services/games"),
    import("@/lib/services/credit"),
    import("@/lib/services/settings"),
    import("@/lib/billing"),
    import("drizzle-orm"),
  ]);
  return { ...dbModule, schema, errors, games, credit, settingsService, billing, orm };
}

describe.skipIf(!hasDatabase)("billing flow (PostgreSQL)", () => {
  let app: Awaited<ReturnType<typeof loadApp>>;
  let rate = 0;
  let required = 0;
  const memberIds: number[] = [];
  const tableIds: number[] = [];
  const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

  async function newMember(creditPaise: number): Promise<number> {
    const phone = `6${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
    const [row] = await app.db
      .insert(app.schema.members)
      .values({ name: `Test ${runId}`, phone, passwordHash: "not-a-real-hash", creditPaise })
      .returning({ id: app.schema.members.id });
    memberIds.push(row.id);
    return row.id;
  }

  async function newTable(): Promise<number> {
    const [row] = await app.db
      .insert(app.schema.tables)
      .values({ name: `zz-test-${runId}-${tableIds.length + 1}`, position: 9_999 })
      .returning({ id: app.schema.tables.id });
    tableIds.push(row.id);
    return row.id;
  }

  /** Pretends the game started `seconds` ago. */
  async function backdate(sessionId: number, seconds: number): Promise<void> {
    const { sql } = app.orm;
    await app.db.execute(
      sql`update sessions set started_at = now() - (${seconds}::int * interval '1 second') where id = ${sessionId}`,
    );
  }

  async function memberCredit(memberId: number): Promise<number> {
    const [row] = await app.db
      .select({ creditPaise: app.schema.members.creditPaise })
      .from(app.schema.members)
      .where(app.orm.eq(app.schema.members.id, memberId));
    return row.creditPaise;
  }

  async function sessionRow(sessionId: number) {
    const [row] = await app.db
      .select()
      .from(app.schema.sessions)
      .where(app.orm.eq(app.schema.sessions.id, sessionId));
    return row;
  }

  async function charges(sessionId: number) {
    const { and, eq } = app.orm;
    return app.db
      .select()
      .from(app.schema.transactions)
      .where(and(eq(app.schema.transactions.sessionId, sessionId), eq(app.schema.transactions.type, "charge")));
  }

  async function start(memberId: number, tableId: number): Promise<number> {
    const result = await app.games.startGame({ memberId, tableId });
    if (!result.ok) throw new Error(`expected the game to start, got ${result.code}`);
    return result.sessionId;
  }

  beforeAll(async () => {
    app = await loadApp();
    const club = await app.settingsService.getSettings();
    rate = club.hourlyRatePaise;
    required = app.billing.requiredBalanceToStart(club.minBalancePaise, rate);
  });

  afterAll(async () => {
    if (!app) return;
    const { inArray } = app.orm;
    const { transactions, sessions, logs, authSessions, members, tables } = app.schema;
    if (memberIds.length > 0) {
      await app.db.delete(transactions).where(inArray(transactions.memberId, memberIds));
      await app.db.delete(sessions).where(inArray(sessions.memberId, memberIds));
      await app.db.delete(logs).where(inArray(logs.memberId, memberIds));
      await app.db.delete(authSessions).where(inArray(authSessions.memberId, memberIds));
      await app.db.delete(members).where(inArray(members.id, memberIds));
    }
    if (tableIds.length > 0) await app.db.delete(tables).where(inArray(tables.id, tableIds));
    await app.pool.end();
  });

  it("refuses to start below the minimum balance", async () => {
    const member = await newMember(required - 1);
    const table = await newTable();
    const result = await app.games.startGame({ memberId: member, tableId: table });
    expect(result).toEqual({ ok: false, code: "low_credit", requiredPaise: required });
    expect(await memberCredit(member)).toBe(required - 1);
  });

  it("charges a game exactly once when Stop arrives eight times at once", async () => {
    const credit = required + app.billing.costForMinutes(60, rate);
    const member = await newMember(credit);
    const table = await newTable();
    const sessionId = await start(member, table);
    await backdate(sessionId, 570); // 9.5 minutes → 10 billed minutes

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        app.games.settleGame(sessionId, i % 2 === 0 ? { by: "member", memberId: member } : { by: "owner" }),
      ),
    );

    expect(results.filter((r) => r.status === "settled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "already_settled")).toHaveLength(7);

    const expected = app.billing.costForMinutes(10, rate);
    const ledger = await charges(sessionId);
    expect(ledger).toHaveLength(1);
    expect(ledger[0].amountPaise).toBe(-expected);
    expect(ledger[0].balanceAfterPaise).toBe(credit - expected);
    expect(await memberCredit(member)).toBe(credit - expected);

    const session = await sessionRow(sessionId);
    expect(session.status).toBe("completed");
    expect(session.billedMinutes).toBe(10);
    expect(session.amountPaise).toBe(expected);

    // Stopping again later changes nothing.
    const again = await app.games.stopGameForMember(member, sessionId);
    expect(again).toEqual({ status: "already_stopped", sessionId });
    expect(await memberCredit(member)).toBe(credit - expected);
  });

  it("allows one running game per member and per table", async () => {
    const credit = required + app.billing.costForMinutes(60, rate);
    const [alice, bob] = [await newMember(credit), await newMember(credit)];
    const [tableOne, tableTwo] = [await newTable(), await newTable()];

    const sessionId = await start(alice, tableOne);
    expect(await app.games.startGame({ memberId: bob, tableId: tableOne })).toEqual({ ok: false, code: "table_busy" });
    expect(await app.games.startGame({ memberId: alice, tableId: tableTwo })).toEqual({ ok: false, code: "member_busy" });
    // Pressing Start again on the same table returns the same game.
    expect(await app.games.startGame({ memberId: alice, tableId: tableOne })).toEqual({
      ok: true,
      sessionId,
      alreadyRunning: true,
    });

    // The database itself refuses a second running game, whatever the code does.
    const { sessions } = app.schema;
    const secondOnTable = await app.db
      .insert(sessions)
      .values({ memberId: bob, tableId: tableOne, ratePaisePerHour: rate })
      .then(() => null, (error: unknown) => error);
    expect(app.errors.uniqueViolationOf(secondOnTable)).toBe("sessions_one_running_per_table");

    const secondForMember = await app.db
      .insert(sessions)
      .values({ memberId: alice, tableId: tableTwo, ratePaisePerHour: rate })
      .then(() => null, (error: unknown) => error);
    expect(app.errors.uniqueViolationOf(secondForMember)).toBe("sessions_one_running_per_member");

    await app.games.settleGame(sessionId, { by: "owner" });
  });

  it("gives a table to exactly one of six members who press Start together", async () => {
    const credit = required + app.billing.costForMinutes(60, rate);
    const table = await newTable();
    const players = await Promise.all(Array.from({ length: 6 }, () => newMember(credit)));

    const results = await Promise.all(players.map((memberId) => app.games.startGame({ memberId, tableId: table })));
    const winners = results.filter((r) => r.ok);
    expect(winners).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.code === "table_busy")).toHaveLength(5);

    if (winners[0]?.ok) await app.games.settleGame(winners[0].sessionId, { by: "owner" });
  });

  it("stops the game by itself at the exact moment credit runs out", async () => {
    const credit = Math.max(required, app.billing.costForMinutes(15, rate)) + 1;
    const affordable = app.billing.maxAffordableMinutes(credit, rate);
    const member = await newMember(credit);
    const table = await newTable();
    const sessionId = await start(member, table);

    // Nobody presses Stop. Three hours pass after the credit would have run out.
    await backdate(sessionId, affordable * 60 + 3 * 60 * 60);
    expect(await app.games.sweepExpiredGames()).toBeGreaterThanOrEqual(1);

    const session = await sessionRow(sessionId);
    const expected = app.billing.costForMinutes(affordable, rate);
    expect(session.status).toBe("completed");
    expect(session.stopReason).toBe("credit_exhausted");
    expect(session.billedMinutes).toBe(affordable);
    expect(session.amountPaise).toBe(expected);
    expect(expected).toBeLessThanOrEqual(credit);
    // Ended at the run-out moment, not three hours later.
    expect(session.endedAt!.getTime() - session.startedAt.getTime()).toBe(affordable * 60_000);
    expect(await memberCredit(member)).toBe(credit - expected);

    // Sweeping again, or a late Stop, never charges twice.
    await app.games.sweepExpiredGames();
    expect(await app.games.stopGameForMember(member, sessionId)).toEqual({ status: "already_stopped", sessionId });
    expect(await charges(sessionId)).toHaveLength(1);
    expect(await memberCredit(member)).toBe(credit - expected);

    // The table is free again.
    const next = await newMember(required + app.billing.costForMinutes(60, rate));
    const nextSession = await start(next, table);
    await app.games.settleGame(nextSession, { by: "owner" });
  });

  it("keeps a funded game running, and a top-up during the game extends it", async () => {
    const credit = Math.max(required, app.billing.costForMinutes(15, rate));
    const affordable = app.billing.maxAffordableMinutes(credit, rate);
    const member = await newMember(credit);
    const table = await newTable();
    const sessionId = await start(member, table);

    await backdate(sessionId, affordable * 60 - 30);
    await app.games.sweepExpiredGames();
    expect((await sessionRow(sessionId)).status).toBe("running");

    const topUp = await app.credit.addCredit({ memberId: member, amountPaise: app.billing.costForMinutes(60, rate) });
    expect(topUp.ok).toBe(true);

    // Five minutes past the original run-out moment: still running thanks to the top-up.
    await backdate(sessionId, affordable * 60 + 5 * 60 - 30);
    await app.games.sweepExpiredGames();
    expect((await sessionRow(sessionId)).status).toBe("running");

    const stopped = await app.games.settleGame(sessionId, { by: "member", memberId: member });
    expect(stopped.status).toBe("settled");
    if (stopped.status === "settled") {
      expect(stopped.bill.billedMinutes).toBe(affordable + 5);
      expect(stopped.bill.reason).toBe("member");
      expect(stopped.bill.amountPaise).toBe(app.billing.costForMinutes(affordable + 5, rate));
    }
  });

  it("does not let a member stop someone else's game", async () => {
    const credit = required + app.billing.costForMinutes(60, rate);
    const [owner, stranger] = [await newMember(credit), await newMember(credit)];
    const table = await newTable();
    const sessionId = await start(owner, table);

    expect(await app.games.settleGame(sessionId, { by: "member", memberId: stranger })).toEqual({ status: "not_found" });
    expect((await sessionRow(sessionId)).status).toBe("running");
    await app.games.settleGame(sessionId, { by: "owner" });
  });

  it("applies a top-up once per idempotency key, even when sent five times at once", async () => {
    const member = await newMember(0);
    const key = `test-${runId}-key`;
    const results = await Promise.all(
      Array.from({ length: 5 }, () => app.credit.addCredit({ memberId: member, amountPaise: 50_000, idempotencyKey: key })),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.filter((r) => r.ok && !r.duplicate)).toHaveLength(1);
    expect(await memberCredit(member)).toBe(50_000);

    const { and, eq } = app.orm;
    const { transactions } = app.schema;
    const ledger = await app.db
      .select()
      .from(transactions)
      .where(and(eq(transactions.memberId, member), eq(transactions.type, "topup")));
    expect(ledger).toHaveLength(1);
    expect(ledger[0].amountPaise).toBe(50_000);
    expect(ledger[0].balanceAfterPaise).toBe(50_000);
  });

  it("rejects invalid top-ups without touching the balance", async () => {
    const member = await newMember(1_000);
    expect(await app.credit.addCredit({ memberId: member, amountPaise: 0 })).toEqual({ ok: false, code: "too_small" });
    expect(await app.credit.addCredit({ memberId: member, amountPaise: -500 })).toEqual({ ok: false, code: "too_small" });
    expect(await app.credit.addCredit({ memberId: member, amountPaise: 100.5 })).toEqual({ ok: false, code: "invalid_amount" });
    expect(await app.credit.addCredit({ memberId: 2_000_000_000, amountPaise: 500 })).toEqual({ ok: false, code: "member_not_found" });
    expect(await memberCredit(member)).toBe(1_000);
  });

  it("has database guards behind the application rules", async () => {
    const credit = required + app.billing.costForMinutes(60, rate);
    const member = await newMember(credit);
    const table = await newTable();
    const sessionId = await start(member, table);
    await app.games.settleGame(sessionId, { by: "owner" });

    const { sql } = app.orm;
    // A balance can never be negative.
    const negative = await app.db
      .execute(sql`update members set credit_paise = -1 where id = ${member}`)
      .then(() => null, (error: unknown) => error);
    expect(app.errors.pgErrorOf(negative)?.code).toBe("23514");

    // A second charge for the same game is impossible.
    const secondCharge = await app.db
      .insert(app.schema.transactions)
      .values({ memberId: member, type: "charge", amountPaise: -100, balanceAfterPaise: 0, sessionId })
      .then(() => null, (error: unknown) => error);
    expect(app.errors.uniqueViolationOf(secondCharge)).toBe("transactions_one_charge_per_session");
  });
});
