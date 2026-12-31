import { pruneSecurityTables } from "@/lib/security/rate-limit";
import { sweepExpiredGames } from "@/lib/services/games";
import { ensureSeedData } from "@/lib/services/settings";

/**
 * In-process background job, started once by `src/instrumentation.ts` when
 * the server boots. Every few seconds it ends games whose credit has run
 * out — no browser needs to be open. (On serverless hosts with no
 * long-running process, call POST /api/cron/sweep from a scheduler instead.)
 */

const SWEEP_INTERVAL_MS = 5_000;
const PRUNE_EVERY_TICKS = 120; // about every 10 minutes

interface JobState {
  timer: NodeJS.Timeout;
  busy: boolean;
  seeded: boolean;
  ticks: number;
  lastError: string | null;
}

const globalForJobs = globalThis as typeof globalThis & { __snookerClubJobs?: JobState };

async function tick(state: JobState): Promise<void> {
  if (state.busy) return;
  state.busy = true;
  try {
    if (!state.seeded) {
      await ensureSeedData();
      state.seeded = true;
    }
    const stopped = await sweepExpiredGames();
    if (stopped > 0) console.log(`[jobs] auto-stopped ${stopped} game(s): credit ran out`);
    if (state.ticks % PRUNE_EVERY_TICKS === 0) await pruneSecurityTables();
    state.lastError = null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Log a persistent failure once, not every five seconds.
    if (message !== state.lastError) console.error("[jobs] background sweep failed:", message);
    state.lastError = message;
  } finally {
    state.ticks++;
    state.busy = false;
  }
}

export function startBackgroundJobs(): void {
  if (globalForJobs.__snookerClubJobs) return;
  const state: JobState = {
    timer: setInterval(() => void tick(state), SWEEP_INTERVAL_MS),
    busy: false,
    seeded: false,
    ticks: 0,
    lastError: null,
  };
  state.timer.unref();
  globalForJobs.__snookerClubJobs = state;
  void tick(state);
}
