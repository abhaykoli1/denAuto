import { apiJson } from "@/lib/api/client";

export interface Tournament {
  id: number;
  name: string;
  description: string | null;
  format: "knockout" | "league";
  gameType: string;
  entryFeePaise: number;
  prizePaise: number;
  maxPlayers: number;
  status: "draft" | "open" | "running" | "completed" | "cancelled";
  scheduledAt: string | null;
  championMemberId: number | null;
  prizePaid: boolean;
  entryCount: number;
  createdAt: string;
}

export interface TournamentEntry {
  id: number;
  tournamentId: number;
  memberId: number;
  memberName: string;
  status: string;
  seed: number | null;
  entryFeePaise: number;
  createdAt: string;
}

export interface TournamentMatch {
  id: number;
  tournamentId: number;
  round: number;
  roundName: string;
  matchNo: number;
  player1Id: number | null;
  player2Id: number | null;
  player1Label: string;
  player2Label: string;
  winnerId: number | null;
  score1: number | string | null;
  score2: number | string | null;
  tableId: number | null;
  sessionId: number | null;
  status: "pending" | "running" | "completed";
  startedAt: string | null;
  endedAt: string | null;
}

export interface LeagueStanding {
  memberId: number;
  memberName: string;
  played: number;
  won: number;
  lost: number;
  points: number;
}

export interface TournamentDetail {
  tournament: Tournament;
  entries: TournamentEntry[];
  matches: TournamentMatch[];
  standings: LeagueStanding[];
}

export async function listTournaments(): Promise<Tournament[]> {
  return (await apiJson<Tournament[]>("/api/tournaments")) ?? [];
}

export async function getTournamentDetail(id: number): Promise<TournamentDetail | null> {
  return apiJson<TournamentDetail>(`/api/tournaments/${id}`);
}
