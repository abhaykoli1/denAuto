import { apiJson } from "@/lib/api/client";
import type { ClubSettings } from "./settings";
import type { LiveTable, StopReason } from "./games";

/** Read models for the owner dashboard and members' history screens (via FastAPI). */

export interface ClubStats {
  revenueTodayPaise: number;
  revenueMonthPaise: number;
  revenueTotalPaise: number;
  topUpsTodayPaise: number;
  gamesToday: number;
  memberCount: number;
  creditHeldPaise: number;
  cafeRevenueTodayPaise: number;
}

const EMPTY_STATS: ClubStats = {
  revenueTodayPaise: 0,
  revenueMonthPaise: 0,
  revenueTotalPaise: 0,
  topUpsTodayPaise: 0,
  gamesToday: 0,
  memberCount: 0,
  creditHeldPaise: 0,
  cafeRevenueTodayPaise: 0,
};

export async function getStats(): Promise<ClubStats> {
  return (await apiJson<ClubStats>("/api/owner/stats")) ?? EMPTY_STATS;
}

export interface DailyRevenue {
  day: string;
  startMs: number;
  revenuePaise: number;
  games: number;
}

export async function getDailyRevenue(days = 7): Promise<DailyRevenue[]> {
  const data = await apiJson<DailyRevenue[]>(`/api/owner/daily-revenue?days=${days}`);
  return data ?? [];
}

export interface LiveSnapshot {
  serverNow: string;
  settings: ClubSettings;
  tables: LiveTable[];
  stats: ClubStats;
}

export async function getLiveSnapshot(): Promise<LiveSnapshot> {
  const data = await apiJson<LiveSnapshot>("/api/owner/live");
  if (data) return data;
  return {
    serverNow: new Date().toISOString(),
    settings: {
      ratePerMinPaise: 0,
      hourlyRatePaise: 0,
      extraPlayerRatePerMinPaise: 0,
      extraPlayerChargeEnabled: true,
      basePlayers: 2,
      maxPlayers: 6,
      minBalancePaise: 0,
      lightOffDelaySeconds: 0,
      lightManualHoldMinutes: 15,
    },
    tables: [],
    stats: EMPTY_STATS,
  };
}

export interface Page<T> {
  rows: T[];
  page: number;
  hasNext: boolean;
}

export function parsePage(value: string | string[] | undefined): number {
  const text = Array.isArray(value) ? value[0] : value;
  const page = Number.parseInt(text ?? "1", 10);
  return Number.isFinite(page) && page >= 1 && page <= 100_000 ? page : 1;
}

export interface BillSegment {
  fromAt: string;
  playerCount: number;
  ratePerMinPaise: number;
}

export interface BillBreakdownRow {
  ratePerMinPaise: number;
  minutes: number;
  amountPaise: number;
}

export interface BillRow {
  id: number;
  memberId: number;
  memberName: string;
  memberPhone: string;
  tableName: string;
  gameName: string | null;
  startedAt: Date;
  endedAt: Date;
  billedMinutes: number;
  amountPaise: number;
  ratePerMinPaise: number;
  effectiveRatePerMinPaise: number;
  ratePaisePerHour: number;
  playerCount: number;
  segments: BillSegment[];
  breakdown: BillBreakdownRow[] | null;
  kind: string;
  stopReason: StopReason;
  balanceAfterPaise: number | null;
}

interface BillWire extends Omit<BillRow, "startedAt" | "endedAt"> {
  startedAt: string;
  endedAt: string;
}

function toBill(row: BillWire): BillRow {
  return {
    ...row,
    gameName: row.gameName ?? null,
    startedAt: new Date(row.startedAt),
    endedAt: new Date(row.endedAt),
    // The API stores breakdown rows snake_case; normalise defensively so a
    // missing rate can never reach the money formatter as undefined.
    breakdown: row.breakdown?.map((segment) => {
      const segmentWire = segment as unknown as {
        ratePerMinPaise?: number;
        rate_per_min_paise?: number;
        minutes?: number;
        amountPaise?: number;
        amount_paise?: number;
      };
      const ratePerMinPaise = segmentWire.ratePerMinPaise ?? segmentWire.rate_per_min_paise ?? 0;
      const minutes = segmentWire.minutes ?? 0;
      const amountPaise = segmentWire.amountPaise ?? segmentWire.amount_paise ?? ratePerMinPaise * minutes;
      return { ratePerMinPaise, minutes, amountPaise };
    }) ?? null,
  };
}

const EMPTY_PAGE = <T,>(page = 1): Page<T> => ({ rows: [], page, hasNext: false });

export async function listBills(options: { memberId?: number; page?: number; pageSize?: number } = {}): Promise<Page<BillRow>> {
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 20;
  const path = options.memberId
    ? `/api/members/me/bills?page=${page}&pageSize=${pageSize}`
    : `/api/owner/bills?page=${page}&pageSize=${pageSize}`;
  const data = await apiJson<Page<BillWire>>(path);
  if (!data) return EMPTY_PAGE(page);
  return { rows: data.rows.map(toBill), page: data.page, hasNext: data.hasNext };
}

export async function getBill(sessionId: number, memberId?: number): Promise<BillRow | null> {
  const path = memberId ? `/api/members/me/bills/${sessionId}` : `/api/owner/bills/${sessionId}`;
  const data = await apiJson<BillWire>(path);
  return data ? toBill(data) : null;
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

interface TopUpWire extends Omit<TopUpRow, "createdAt"> {
  createdAt: string;
}

export async function listTopUps(options: { memberId?: number; page?: number; pageSize?: number } = {}): Promise<Page<TopUpRow>> {
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 20;
  const path = options.memberId
    ? `/api/members/me/topups?page=${page}&pageSize=${pageSize}`
    : `/api/owner/topups?page=${page}&pageSize=${pageSize}`;
  const data = await apiJson<Page<TopUpWire>>(path);
  if (!data) return EMPTY_PAGE(page);
  return { rows: data.rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt) })), page: data.page, hasNext: data.hasNext };
}

export interface OwnerMemberRow {
  id: number;
  name: string;
  phone: string;
  creditPaise: number;
  createdAt: Date;
  playingOn: string | null;
}

interface OwnerMemberWire extends Omit<OwnerMemberRow, "createdAt"> {
  createdAt: string;
}

export async function listMembersForOwner(options: { query?: string; page?: number; pageSize?: number } = {}): Promise<Page<OwnerMemberRow>> {
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 25;
  const q = encodeURIComponent(options.query ?? "");
  const data = await apiJson<Page<OwnerMemberWire>>(`/api/owner/members?q=${q}&page=${page}&pageSize=${pageSize}`);
  if (!data) return EMPTY_PAGE(page);
  return { rows: data.rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt) })), page: data.page, hasNext: data.hasNext };
}

export interface LogRow {
  id: number;
  createdAt: Date;
  actor: "member" | "owner" | "system";
  action: string;
  message: string;
  ip: string | null;
}

interface LogWire extends Omit<LogRow, "createdAt"> {
  createdAt: string;
}

export async function listLogs(options: { page?: number; pageSize?: number } = {}): Promise<Page<LogRow>> {
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 40;
  const data = await apiJson<Page<LogWire>>(`/api/owner/logs?page=${page}&pageSize=${pageSize}`);
  if (!data) return EMPTY_PAGE(page);
  return { rows: data.rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt) })), page: data.page, hasNext: data.hasNext };
}
