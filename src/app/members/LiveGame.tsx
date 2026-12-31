"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PendingButton } from "@/components/PendingButton";
import { MiniTable } from "@/components/SnookerArt";
import { chargeSoFar } from "@/lib/billing";
import { formatClock, formatMinutes, formatTime } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import { CSRF_FIELD } from "@/lib/security/constants";

export interface LiveGameProps {
  sessionId: number;
  tableName: string;
  /** ISO timestamps from the server clock. */
  startedAt: string;
  serverNow: string;
  autoStopAt: string;
  ratePaisePerHour: number;
  creditPaise: number;
  csrf: string;
}

/**
 * The member's running game. The server owns the timer; this component only
 * displays it, using the server's clock (not the phone's) as its reference.
 */
export function LiveGame(props: LiveGameProps) {
  const router = useRouter();
  const startedMs = Date.parse(props.startedAt);
  const stopMs = Date.parse(props.autoStopAt);
  const [nowMs, setNowMs] = useState(() => Date.parse(props.serverNow));

  useEffect(() => {
    const offset = Date.parse(props.serverNow) - Date.now();
    const timer = setInterval(() => setNowMs(Date.now() + offset), 500);
    return () => clearInterval(timer);
  }, [props.serverNow]);

  const exhausted = nowMs >= stopMs;

  // Stay in step with the server: the owner may add credit or stop the game,
  // and when the credit runs out the server ends the game by itself.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = setInterval(refresh, exhausted ? 2_000 : 15_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router, exhausted]);

  const elapsedSeconds = Math.max(0, Math.floor((Math.min(nowMs, stopMs) - startedMs) / 1000));
  const bill = chargeSoFar(elapsedSeconds, props.ratePaisePerHour, props.creditPaise);
  const minutesLeft = Math.max(0, Math.ceil((stopMs - nowMs) / 60_000));
  const runningLow = !exhausted && minutesLeft <= 5;

  return (
    <section className="card-dark rise rise-2 p-4" aria-label={`Game running on ${props.tableName}`}>
      <div className="mb-3 flex items-center justify-between gap-3 px-1">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <span className="live-dot" aria-hidden />
          {exhausted ? "Credit used up — stopping" : "Game running"}
        </p>
        <p className="font-display text-lg font-semibold">{props.tableName}</p>
      </div>

      <MiniTable>
        <div className="px-3 py-7 text-center">
          <p className="digits text-[clamp(2.6rem,13vw,3.5rem)] font-semibold leading-none" role="timer" aria-live="off">
            {formatClock(elapsedSeconds)}
          </p>
          <p className="eyebrow mt-3 text-chalk/80">Started {formatTime(startedMs)}</p>
        </div>
      </MiniTable>

      <dl className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-white/5 px-3 py-3">
          <dt className="eyebrow text-chalk-dim">Bill so far</dt>
          <dd className="mt-1 font-display text-2xl font-semibold text-brass-300">{formatPaise(bill)}</dd>
        </div>
        <div className={`rounded-xl px-3 py-3 ${runningLow ? "bg-cue-600/25" : "bg-white/5"}`}>
          <dt className="eyebrow text-chalk-dim">Auto-stop at</dt>
          <dd className="mt-1 text-lg font-semibold leading-tight">
            {formatTime(stopMs)}
            <span className={`block text-xs font-medium ${runningLow ? "text-cue-300" : "text-chalk-dim"}`}>
              {exhausted ? "time is up" : `${formatMinutes(minutesLeft)} left`}
            </span>
          </dd>
        </div>
      </dl>

      <form method="post" action="/members/game/stop" className="mt-4">
        <input type="hidden" name={CSRF_FIELD} value={props.csrf} />
        <input type="hidden" name="sessionId" value={props.sessionId} />
        <PendingButton className="btn btn-stop w-full text-base" pendingLabel="Stopping…">
          Stop game · pay {formatPaise(bill)}
        </PendingButton>
      </form>

      <p className="mt-3 px-1 text-xs leading-relaxed text-chalk-dim">
        The timer runs on the club&apos;s server. You can close this page: the game keeps running and stops by itself
        when your credit runs out.
      </p>
    </section>
  );
}
