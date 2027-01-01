import { internalFetch } from "@/lib/api/client";

/**
 * In-process background job, started once by `src/instrumentation.ts`.
 * The heavy lifting (auto-stop at the exact credit run-out moment, lights
 * reconcile, pruning) happens in the FastAPI backend's own loop; this job
 * nudges it from the Next.js process as a second driver, and seeds first-run
 * data. On hosts where only FastAPI runs, its loop alone is sufficient.
 */

const SWEEP_INTERVAL_MS = 5_000;

interface JobState {
  timer: NodeJS.Timeout;
  busy: boolean;
  seeded: boolean;
  lastError: string | null;
}

const globalForJobs = globalThis as typeof globalThis & { __denAutoJobs?: JobState };

async function tick(state: JobState): Promise<void> {
  if (state.busy) return;
  state.busy = true;
  try {
    if (!state.seeded) {
      await internalFetch("/api/internal/seed");
      state.seeded = true;
    }
    const response = await internalFetch("/api/internal/sweep");
    if (response?.ok) {
      const data = (await response.json().catch(() => null)) as { stopped?: number } | null;
      if (data?.stopped) console.log(`[jobs] auto-stopped ${data.stopped} game(s): credit ran out (backend)`);
    }
    state.lastError = null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message !== state.lastError) console.error("[jobs] background sweep failed:", message);
    state.lastError = message;
  } finally {
    state.busy = false;
  }
}

export function startBackgroundJobs(): void {
  if (globalForJobs.__denAutoJobs) return;
  const state: JobState = {
    timer: setInterval(() => void tick(state), SWEEP_INTERVAL_MS),
    busy: false,
    seeded: false,
    lastError: null,
  };
  state.timer.unref();
  globalForJobs.__denAutoJobs = state;
  void tick(state);
}
