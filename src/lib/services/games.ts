import { apiJson, internalFetch } from "@/lib/api/client";

/**
 * Game reads for server-rendered pages. All writes (start/stop/add-player)
 * go straight from browser forms/fetches to the FastAPI backend.
 */

export type StopReason = "member" | "owner" | "credit_exhausted";

export interface RateSegmentView {
  fromAt: string;
  playerCount: number;
  ratePerMinPaise: number;
}

export interface TablePricing {
  base_rate_per_min_paise: number;
  extra_player_rate_per_min_paise: number;
  extra_player_charge_enabled: boolean;
  base_players: number;
  max_players: number;
}

export interface GameSlot {
  memberId: number | null;
  name: string;
  isPayer: boolean;
  isYou?: boolean;
  joinedAt?: string | null;
}

export interface LiveGame {
  sessionId: number;
  memberId?: number;
  memberName?: string;
  memberPhone?: string;
  startedAt: string;
  autoStopAt: string | null;
  ratePerMinPaise: number;
  hourlyRatePaise: number;
  creditPaise?: number;
  billSoFarPaise: number;
  playerCount: number;
  isPayer?: boolean;
  slots?: GameSlot[];
  segments: RateSegmentView[];
  kind: string;
  tournamentId?: number | null;
  tournamentMatchId?: number | null;
  gameName?: string | null;
  pricing?: TablePricing;
}

export interface LiveTable {
  id: number;
  name: string;
  position: number;
  isActive: boolean;
  lightOn: boolean;
  lightEnabled: boolean;
  lightDeviceId: string | null;
  pricing: TablePricing;
  ratePerMinPaise: number;
  extraPlayerRatePerMinPaise: number;
  extraPlayerChargeEnabled: boolean;
  basePlayers: number;
  maxPlayers: number;
  ratePerMinOverridePaise: number | null;
  extraRateOverridePaise: number | null;
  extraEnabledOverride: boolean | null;
  basePlayersOverride: number | null;
  maxPlayersOverride: number | null;
  gameId: number | null;
  gameName: string | null;
  gameActive: boolean;
  gameSortOrder: number;
  game: LiveGame | null;
}

/** Every table with the game running on it (owner view includes member details; member view is redacted by the backend). */
export async function listTablesWithGames(): Promise<LiveTable[]> {
  const data = await apiJson<LiveTable[]>("/api/tables/live");
  return data ?? [];
}

/** Asks the backend to settle games whose credit has run out (its own loop also does this continuously). */
export async function sweepExpiredGames(): Promise<number> {
  const response = await internalFetch("/api/internal/sweep");
  if (!response?.ok) return 0;
  const data = (await response.json().catch(() => null)) as { stopped?: number } | null;
  return data?.stopped ?? 0;
}

/** Current backend clock in epoch ms. */
export async function dbNowMs(): Promise<number> {
  const data = await apiJson<{ serverNow?: string }>("/api/health");
  const parsed = data?.serverNow ? Date.parse(data.serverNow) : NaN;
  return Number.isFinite(parsed) ? parsed : Date.now();
}

export interface MemberRunningGame {
  sessionId: number;
  tableId: number;
  tableName: string;
  gameId: number | null;
  gameName: string | null;
  startedAt: Date;
  startedAtIso: string;
  autoStopAt: string | null;
  ratePerMinPaise: number;
  hourlyRatePaise: number;
  playerCount: number;
  isPayer: boolean;
  slots: GameSlot[];
  memberId: number;
  memberName: string;
  creditPaise?: number;
  segments: RateSegmentView[];
  kind: string;
  tournamentId: number | null;
  tournamentMatchId: number | null;
  billSoFarPaise: number;
  lightOn: boolean;
  pricing?: TablePricing;
}

interface RunningGameWire extends Omit<MemberRunningGame, "startedAt"> {
  startedAt: string;
}

export interface GameType {
  id: number;
  name: string;
  description: string | null;
  ratePerMinPaise: number;
  extraPlayerRatePerMinPaise: number;
  extraPlayerChargeEnabled: boolean;
  basePlayers: number;
  maxPlayers: number;
  isActive: boolean;
  sortOrder: number;
  tableCount: number;
  createdAt: string | null;
}

/** All game types the club offers (Pool, Snooker, PlayStation, Chess…) with their per-minute pricing. */
export async function listGameTypes(): Promise<GameType[]> {
  const data = await apiJson<GameType[]>("/api/games");
  return data ?? [];
}

export async function getRunningGameForMember(_memberId?: number): Promise<MemberRunningGame | null> {
  const data = await apiJson<RunningGameWire | null>("/api/members/me/running-game", { method: "GET" });
  if (!data) return null;
  return { ...data, startedAt: new Date(data.startedAt) };
}
