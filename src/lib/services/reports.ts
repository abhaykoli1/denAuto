import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { logs, members, sessions, tables, transactions } from "@/db/schema";
import { CLUB_TIME_ZONE } from "@/lib/format";
import { dbNowMs, listTablesWithGames, sweepExpiredGames, type LiveTable, type StopReason } from "./games";
import { getSettings, type ClubSettings } from "./settings";

/** Read models for the owner dashboard and the members' history screens. */

export interface ClubStats {
  revenueTodayPaise: number;
  revenueMonthPaise: number;
  revenueTotalPaise: number;
  topUpsTodayPaise: number;
  gamesToday: number;
  memberCount: number;
  /** Prepaid credit currently held for members. */
  creditHeldPaise: number;
}

/** Revenue is money actually billed for games; "today" and "month" follow the club's time zone. */
export async function getStats(): Promise<ClubStats> {
  const tz = CLUB_TIME_ZONE;
  const money = await db.execute(sql`
    with bounds as (
      select
        (date_trunc('day', now() at time zone ${tz}::text) at time zone ${tz}::text) as today_start,
        (date_trunc('month', now() at time zone ${tz}::text) at time zone ${tz}::text) as month_start
    )
    select
      coalesce(sum(-t.amount_paise) filter (where t.type = 'charge' and t.created_at >= b.today_start), 0)::float8 as revenue_today,
      coalesce(sum(-t.amount_paise) filter (where t.type = 'charge' and t.created_at >= b.month_start), 0)::float8 as revenue_month,
      coalesce(sum(-t.amount_paise) filter (where t.type = 'charge'), 0)::float8 as revenue_total,
      coalesce(sum(t.amount_paise) filter (where t.type = 'topup' and t.created_at >= b.today_start), 0)::float8 as topups_today,
      (count(*) filter (where t.type = 'charge' and t.created_at >= b.today_start))::int as games_today
    from bounds b
    left join transactions t on true
    group by b.today_start, b.month_start
  `);
  const [people] = await db
    .select({
      memberCount: sql<number>`count(*)::int`,
      creditHeldPaise: sql<number>`coalesce(sum(${members.creditPaise}), 0)::float8`,
    })
    .from(members);

  const row = money.rows[0] ?? {};
  return {
    revenueTodayPaise: Number(row.revenue_today ?? 0),
    revenueMonthPaise: Number(row.revenue_month ?? 0),
    revenueTotalPaise: Number(row.revenue_total ?? 0),
    topUpsTodayPaise: Number(row.topups_today ?? 0),
    gamesToday: Number(row.games_today ?? 0),
    memberCount: Number(people?.memberCount ?? 0),
    creditHeldPaise: Number(people?.creditHeldPaise ?? 0),
  };
}

export interface DailyRevenue {
  /** Club-local calendar day, YYYY-MM-DD. */
  day: string;
  /** Start of that day as epoch milliseconds. */
  startMs: number;
  revenuePaise: number;
  games: number;
}

export async function getDailyRevenue(days = 7): Promise<DailyRevenue[]> {
  const tz = CLUB_TIME_ZONE;
  const span = Math.max(1, Math.min(31, days)) - 1;
  const result = await db.execute(sql`
    select
      to_char(d.day, 'YYYY-MM-DD') as day,
      (extract(epoch from (d.day at time zone ${tz}::text)) * 1000)::float8 as start_ms,
      coalesce(sum(-t.amount_paise), 0)::float8 as revenue,
      count(t.id)::int as games
    from generate_series(
      date_trunc('day', now() at time zone ${tz}::text) - (${span}::int * interval '1 day'),
      date_trunc('day', now() at time zone ${tz}::text),
      interval '1 day'
    ) as d(day)
    left join transactions t
      on t.type = 'charge'
     and t.created_at >= (d.day at time zone ${tz}::text)
     and t.created_at < ((d.day + interval '1 day') at time zone ${tz}::text)
    group by d.day
    order by d.day
  `);
  return result.rows.map((row) => ({
    day: String(row.day),
    startMs: Number(row.start_ms),
    revenuePaise: Number(row.revenue),
    games: Number(row.games),
  }));
}

export interface LiveSnapshot {
  serverNow: string;
  settings: ClubSettings;
  tables: LiveTable[];
  stats: ClubStats;
}

/** Everything the live dashboard shows. Settles overdue games first, so it is always current. */
export async function getLiveSnapshot(): Promise<LiveSnapshot> {
  await sweepExpiredGames();
  const [settings, tableList, stats, nowMs] = await Promise.all([
    getSettings(),
    listTablesWithGames(),
    getStats(),
    dbNowMs(),
  ]);
  return { serverNow: new Date(nowMs).toISOString(), settings, tables: tableList, stats };
}

export interface Page<T> {
  rows: T[];
  page: number;
  hasNext: boolean;
}

function paginate<T>(rows: T[], page: number, pageSize: number): Page<T> {
  return { rows: rows.slice(0, pageSize), page, hasNext: rows.length > pageSize };
}

export function parsePage(value: string | string[] | undefined): number {
  const text = Array.isArray(value) ? value[0] : value;
  const page = Number.parseInt(text ?? "1", 10);
  return Number.isFinite(page) && page >= 1 && page <= 100_000 ? page : 1;
}

export interface BillRow {
  id: number;
  memberId: number;
  memberName: string;
  memberPhone: string;
  tableName: string;
  startedAt: Date;
  endedAt: Date;
  billedMinutes: number;
  amountPaise: number;
  ratePaisePerHour: number;
  stopReason: StopReason;
  balanceAfterPaise: number | null;
}

const billColumns = {
  id: sessions.id,
  memberId: sessions.memberId,
  memberName: members.name,
  memberPhone: members.phone,
  tableName: tables.name,
  startedAt: sessions.startedAt,
  endedAt: sessions.endedAt,
  billedMinutes: sessions.billedMinutes,
  amountPaise: sessions.amountPaise,
  ratePaisePerHour: sessions.ratePaisePerHour,
  stopReason: sessions.stopReason,
  balanceAfterPaise: transactions.balanceAfterPaise,
};

type RawBill = {
  [K in keyof BillRow]: K extends "endedAt" | "billedMinutes" | "amountPaise" | "stopReason" ? BillRow[K] | null : BillRow[K];
};

function toBill(row: RawBill): BillRow {
  return {
    ...row,
    endedAt: row.endedAt ?? row.startedAt,
    billedMinutes: row.billedMinutes ?? 0,
    amountPaise: row.amountPaise ?? 0,
    stopReason: row.stopReason ?? "member",
  };
}

function billQuery() {
  return db
    .select(billColumns)
    .from(sessions)
    .innerJoin(members, eq(members.id, sessions.memberId))
    .innerJoin(tables, eq(tables.id, sessions.tableId))
    .leftJoin(transactions, and(eq(transactions.sessionId, sessions.id), eq(transactions.type, "charge")));
}

/** Completed games, newest first. Pass `memberId` to restrict to one member. */
export async function listBills(options: { memberId?: number; page?: number; pageSize?: number } = {}): Promise<Page<BillRow>> {
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 20;
  const rows = await billQuery()
    .where(
      and(eq(sessions.status, "completed"), options.memberId ? eq(sessions.memberId, options.memberId) : undefined),
    )
    .orderBy(desc(sessions.endedAt), desc(sessions.id))
    .limit(pageSize + 1)
    .offset((page - 1) * pageSize);
  return paginate(rows.map(toBill), page, pageSize);
}

/** One bill. With `memberId`, only if it belongs to that member. */
export async function getBill(sessionId: number, memberId?: number): Promise<BillRow | null> {
  const [row] = await billQuery().where(
    and(
      eq(sessions.id, sessionId),
      eq(sessions.status, "completed"),
      memberId ? eq(sessions.memberId, memberId) : undefined,
    ),
  );
  return row ? toBill(row) : null;
}

export interface TopUpRow {
  id: number;
  memberId: number;
  memberName: string;
  memberPhone: string;
  amountPaise: number;
  balanceAfterPaise: number;
  note: string | null;
  createdAt: Date;
}

export async function listTopUps(options: { memberId?: number; page?: number; pageSize?: number } = {}): Promise<Page<TopUpRow>> {
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 20;
  const rows = await db
    .select({
      id: transactions.id,
      memberId: transactions.memberId,
      memberName: members.name,
      memberPhone: members.phone,
      amountPaise: transactions.amountPaise,
      balanceAfterPaise: transactions.balanceAfterPaise,
      note: transactions.note,
      createdAt: transactions.createdAt,
    })
    .from(transactions)
    .innerJoin(members, eq(members.id, transactions.memberId))
    .where(
      and(eq(transactions.type, "topup"), options.memberId ? eq(transactions.memberId, options.memberId) : undefined),
    )
    .orderBy(desc(transactions.createdAt), desc(transactions.id))
    .limit(pageSize + 1)
    .offset((page - 1) * pageSize);
  return paginate(rows, page, pageSize);
}

export interface OwnerMemberRow {
  id: number;
  name: string;
  phone: string;
  creditPaise: number;
  createdAt: Date;
  playingOn: string | null;
}

export async function listMembersForOwner(options: { query?: string; page?: number; pageSize?: number } = {}): Promise<Page<OwnerMemberRow>> {
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 25;
  const search = (options.query ?? "").trim().slice(0, 60);
  const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
  const rows = await db
    .select({
      id: members.id,
      name: members.name,
      phone: members.phone,
      creditPaise: members.creditPaise,
      createdAt: members.createdAt,
      playingOn: tables.name,
    })
    .from(members)
    .leftJoin(sessions, and(eq(sessions.memberId, members.id), eq(sessions.status, "running")))
    .leftJoin(tables, eq(tables.id, sessions.tableId))
    .where(search ? or(ilike(members.name, pattern), ilike(members.phone, pattern)) : undefined)
    .orderBy(asc(sql`lower(${members.name})`), asc(members.id))
    .limit(pageSize + 1)
    .offset((page - 1) * pageSize);
  return paginate(rows, page, pageSize);
}

export interface LogRow {
  id: number;
  createdAt: Date;
  actor: "member" | "owner" | "system";
  action: string;
  message: string;
  ip: string | null;
}

export async function listLogs(options: { page?: number; pageSize?: number } = {}): Promise<Page<LogRow>> {
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 40;
  const rows = await db
    .select({
      id: logs.id,
      createdAt: logs.createdAt,
      actor: logs.actor,
      action: logs.action,
      message: logs.message,
      ip: logs.ip,
    })
    .from(logs)
    .orderBy(desc(logs.id))
    .limit(pageSize + 1)
    .offset((page - 1) * pageSize);
  return paginate(rows, page, pageSize);
}
