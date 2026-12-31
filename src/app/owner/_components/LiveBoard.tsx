"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Notice } from "@/components/Notice";
import { MiniTable } from "@/components/SnookerArt";
import { chargeSoFar } from "@/lib/billing";
import { formatClock, formatMinutes, formatTime } from "@/lib/format";
import { formatPaise, formatPaiseShort } from "@/lib/money";
import type { LiveTable } from "@/lib/services/games";
import type { LiveSnapshot } from "@/lib/services/reports";
import { ownerApi } from "./api";

const POLL_MS = 4_000;

function Stat({ label, value, hint, accent = false }: { label: string; value: string; hint: string; accent?: boolean }) {
  return (
    <div className={`card-light p-4 ${accent ? "border-felt-500/40 bg-felt-700 text-chalk" : ""}`}>
      <p className={`eyebrow ${accent ? "text-felt-200" : "text-ink-soft"}`}>{label}</p>
      <p className="mt-1.5 truncate font-display text-[clamp(1.35rem,5.5vw,1.9rem)] font-semibold leading-none tracking-tight">
        {value}
      </p>
      <p className={`mt-1.5 truncate text-xs ${accent ? "text-felt-200" : "text-ink-soft"}`}>{hint}</p>
    </div>
  );
}

function TableCard({
  table,
  nowMs,
  onStop,
}: {
  table: LiveTable;
  nowMs: number;
  onStop: (sessionId: number) => Promise<string | null>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const game = table.game;

  // The "confirm" step quietly resets if it is not used.
  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), 6_000);
    return () => clearTimeout(timer);
  }, [confirming]);

  if (!game) {
    return (
      <li className="card-light flex flex-col p-3">
        <div className="mb-2.5 flex items-center justify-between gap-2 px-1">
          <h3 className="min-w-0 truncate font-display text-lg font-semibold">{table.name}</h3>
          <span className="eyebrow flex-none text-ink-soft">{table.isActive ? "Free" : "Closed"}</span>
        </div>
        <MiniTable fill look={table.isActive ? "dim" : "closed"}>
          <div className="flex min-h-20 flex-1 flex-col items-center justify-center px-2 py-4 text-center sm:min-h-[7.5rem]">
            <p className="eyebrow">{table.isActive ? "Waiting for players" : "Out of service"}</p>
          </div>
        </MiniTable>
      </li>
    );
  }

  const startedMs = Date.parse(game.startedAt);
  const stopMs = Date.parse(game.autoStopAt);
  const elapsedSeconds = Math.max(0, Math.floor((Math.min(nowMs, stopMs) - startedMs) / 1000));
  const bill = chargeSoFar(elapsedSeconds, game.ratePaisePerHour, game.creditPaise);
  const minutesLeft = Math.max(0, Math.ceil((stopMs - nowMs) / 60_000));
  const runningLow = minutesLeft <= 5;

  async function stop(sessionId: number) {
    setBusy(true);
    setError(null);
    const message = await onStop(sessionId);
    setBusy(false);
    setConfirming(false);
    if (message) setError(message);
  }

  return (
    <li className="card-light order-first col-span-2 p-3 sm:order-none sm:col-span-1">
      <div className="mb-2.5 flex items-center justify-between gap-2 px-1">
        <h3 className="min-w-0 truncate font-display text-lg font-semibold">{table.name}</h3>
        <span className="eyebrow flex flex-none items-center gap-1.5 text-cue-600">
          <span className="live-dot" aria-hidden />
          In use
        </span>
      </div>

      <MiniTable>
        <div className="flex min-h-[7.5rem] flex-col items-center justify-center px-3 py-4 text-center">
          <p className="max-w-full truncate font-semibold">{game.memberName}</p>
          <p className="digits mt-1 text-4xl font-semibold leading-none" role="timer" aria-live="off">
            {formatClock(elapsedSeconds)}
          </p>
          <p className="eyebrow mt-2 text-chalk/80">Since {formatTime(startedMs)}</p>
        </div>
      </MiniTable>

      <dl className="mt-3 grid grid-cols-3 gap-2 px-1 text-sm">
        <div>
          <dt className="text-xs text-ink-soft">Bill so far</dt>
          <dd className="font-semibold">{formatPaise(bill)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-soft">Credit</dt>
          <dd className="font-semibold">{formatPaise(game.creditPaise)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-soft">Auto-stop</dt>
          <dd className={`font-semibold ${runningLow ? "text-cue-600" : ""}`}>
            {formatTime(stopMs)}
            <span className="block text-xs font-medium text-ink-soft">{formatMinutes(minutesLeft)} left</span>
          </dd>
        </div>
      </dl>

      {error && (
        <Notice tone="error" theme="light" className="mt-3">
          {error}
        </Notice>
      )}

      <div className="mt-3 flex gap-2">
        {confirming ? (
          <>
            <button type="button" className="btn btn-outline-light btn-sm flex-1" disabled={busy} onClick={() => setConfirming(false)}>
              Keep playing
            </button>
            <button type="button" className="btn btn-stop btn-sm flex-1" disabled={busy} onClick={() => stop(game.sessionId)}>
              {busy ? "Stopping…" : `Stop, bill ${formatPaise(bill)}`}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-danger-light btn-sm w-full" onClick={() => setConfirming(true)}>
            Stop &amp; bill this game
          </button>
        )}
      </div>
    </li>
  );
}

/** Live view of every table plus today's numbers. Polls the server; timers tick from the server clock. */
export function LiveBoard({ initial, csrf }: { initial: LiveSnapshot; csrf: string }) {
  const [snapshot, setSnapshot] = useState(initial);
  const [nowMs, setNowMs] = useState(() => Date.parse(initial.serverNow));
  const [offline, setOffline] = useState(false);
  const clockOffset = useRef(0);

  useEffect(() => {
    clockOffset.current = Date.parse(snapshot.serverNow) - Date.now();
  }, [snapshot.serverNow]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now() + clockOffset.current), 500);
    return () => clearInterval(timer);
  }, []);

  const load = useCallback(async () => {
    const result = await ownerApi<LiveSnapshot>("/api/owner/live");
    if (result.ok) {
      setSnapshot(result.data);
      setOffline(false);
    } else if (result.status !== 401) {
      setOffline(true);
    }
  }, []);

  useEffect(() => {
    const poll = () => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [load]);

  const stopGame = useCallback(
    async (sessionId: number): Promise<string | null> => {
      const result = await ownerApi<{ ok: true }>("/api/owner/stop", { method: "POST", csrf, body: { sessionId } });
      await load();
      return result.ok ? null : result.message;
    },
    [csrf, load],
  );

  const { stats, settings, tables } = snapshot;
  const running = tables.filter((table) => table.game).length;
  const open = tables.filter((table) => table.isActive || table.game).length;

  return (
    <div className="space-y-6">
      <section aria-label="Today" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          accent
          label="Billed today"
          value={formatPaise(stats.revenueTodayPaise)}
          hint={`${stats.gamesToday} ${stats.gamesToday === 1 ? "game" : "games"} finished`}
        />
        <Stat
          label="This month"
          value={formatPaise(stats.revenueMonthPaise)}
          hint={`All time ${formatPaise(stats.revenueTotalPaise)}`}
        />
        <Stat label="Top-ups today" value={formatPaise(stats.topUpsTodayPaise)} hint="Credit you added" />
        <Stat
          label="Credit held"
          value={formatPaise(stats.creditHeldPaise)}
          hint={`${stats.memberCount} ${stats.memberCount === 1 ? "member" : "members"}`}
        />
      </section>

      <section aria-labelledby="live-tables-heading">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <h2 id="live-tables-heading" className="font-display text-2xl font-semibold tracking-tight">
            Tables
          </h2>
          <p className="text-sm text-ink-soft" aria-live="polite">
            {running} of {open} in use · {formatPaiseShort(settings.hourlyRatePaise)}/hour
            {offline ? " · reconnecting…" : ""}
          </p>
        </div>

        {tables.length === 0 ? (
          <Notice tone="info" theme="light">
            There are no tables yet. Add some under Settings.
          </Notice>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
            {tables.map((table) => (
              <TableCard key={`${table.id}:${table.game?.sessionId ?? "free"}`} table={table} nowMs={nowMs} onStop={stopGame} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
