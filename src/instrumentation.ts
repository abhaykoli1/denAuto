/**
 * Runs once when the Next.js server starts. Starts the background job that
 * auto-stops games when credit runs out and seeds first-run data.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { startBackgroundJobs } = await import("@/lib/jobs");
  startBackgroundJobs();
}
