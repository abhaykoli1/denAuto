import { apiJson, internalFetch } from "@/lib/api/client";
import { fallbackSettings } from "@/lib/security/auth";

/** Club settings + tables, read from the FastAPI backend. */

export interface ClubSettings {
  ratePerMinPaise: number;
  /** Legacy alias (ratePerMinPaise × 60) kept for older display code. */
  hourlyRatePaise: number;
  extraPlayerRatePerMinPaise: number;
  extraPlayerChargeEnabled: boolean;
  basePlayers: number;
  maxPlayers: number;
  minBalancePaise: number;
  lightOffDelaySeconds: number;
  lightManualHoldMinutes: number;
}

export async function getSettings(): Promise<ClubSettings> {
  const data = await apiJson<ClubSettings>("/api/settings");
  return data ?? fallbackSettings();
}

/** First-run data is seeded by the backend on its startup; this is a belt-and-braces nudge. */
export async function ensureSeedData(): Promise<void> {
  await internalFetch("/api/internal/seed");
}

export interface ClubTableRow {
  id: number;
  name: string;
  position: number;
  isActive: boolean;
  lightOn: boolean;
  lightEnabled: boolean;
  lightDeviceId: string | null;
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
  game: unknown;
}

export async function listTables(): Promise<ClubTableRow[]> {
  const data = await apiJson<ClubTableRow[]>("/api/tables/live");
  return data ?? [];
}
