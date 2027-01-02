"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { PendingButton } from "@/components/PendingButton";
import { MiniTable } from "@/components/SnookerArt";
import { autoStopAtSegmentsMs, chargeSoFarSegments, type RateSegment } from "@/lib/billing";
import { formatClock, formatMinutes, formatTime } from "@/lib/format";
import { formatPaise, formatPaiseShort } from "@/lib/money";
import { CSRF_FIELD, CSRF_HEADER } from "@/lib/security/constants";

export interface LiveGameSegment {
  fromAt: string;
  playerCount: number;
  ratePerMinPaise: number;
}

export interface LiveGameProps {
  sessionId: number;
  tableName: string;
  startedAt: string;
  serverNow: string;
  autoStopAt: string | null;
  segments: LiveGameSegment[];
  ratePerMinPaise: number;
  playerCount: number;
  maxPlayers: number;
  creditPaise: number;
  kind: string;
  lightOn: boolean;
  gameName?: string | null;
  csrf: string;
}

/**
 * The member's running game. The server owns the timer and the bill; this
 * component only displays them (using the server clock as its reference)
 * and lets the member add/remove players — the new per-minute rate applies
 * from the next started minute.
 */
export function LiveGame(props: LiveGameProps) {
  const router = useRouter();
  const startedMs = Date.parse(props.startedAt);
  const segments: RateSegment[] = props.segments.map((s) => ({
    fromAtMs: Date.parse(s.fromAt),
    playerCount: s.playerCount,
    ratePerMinPaise: s.ratePerMinPaise,
  }));
  const billable = props.kind !== "tournament";
  const [nowMs, setNowMs] = useState(() => Date.parse(props.serverNow));
  const [changing, setChanging] = useState(false);
  const [changeError, setChangeError] = useState<string | null>(null);

  useEffect(() => {
    const offset = Date.parse(props.serverNow) - Date.now();
    const timer = setInterval(() => setNowMs(Date.now() + offset), 500);
    return () => clearInterval(timer);
  }, [props.serverNow]);

  const localStopMs = billable ? autoStopAtSegmentsMs(segments, startedMs, props.creditPaise) : null;
  const stopMs = localStopMs ?? (props.autoStopAt ? Date.parse(props.autoStopAt) : Number.POSITIVE_INFINITY);
  const exhausted = billable && Number.isFinite(stopMs) && nowMs >= stopMs;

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

  const elapsedSeconds = Math.max(0, Math.floor((Math.min(nowMs, Number.isFinite(stopMs) ? stopMs : nowMs) - startedMs) / 1000));
  const bill = billable
    ? chargeSoFarSegments({ startedAtMs: startedMs, nowMs, creditPaise: props.creditPaise, segments })
    : 0;
  const minutesLeft = Number.isFinite(stopMs) ? Math.max(0, Math.ceil((stopMs - nowMs) / 60_000)) : null;
  const runningLow = billable && !exhausted && minutesLeft !== null && minutesLeft <= 5;
  const totalMs = billable && Number.isFinite(stopMs) ? stopMs - startedMs : 0;
  const usedFrac = totalMs > 0 ? Math.min(1, Math.max(0, (nowMs - startedMs) / totalMs)) : 0;

  async function changePlayers(next: number) {
    if (changing || next < 1 || next > props.maxPlayers || next === props.playerCount) return;
    setChanging(true);
    setChangeError(null);
    try {
      const response = await fetch(`/api/games/${props.sessionId}/players`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", [CSRF_HEADER]: props.csrf },
        body: JSON.stringify({ playerCount: next }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { message?: string } | null;
        setChangeError(data?.message ?? "Could not change the player count.");
      } else {
        router.refresh();
      }
    } catch {
      setChangeError("Could not reach the server. Please try again.");
    } finally {
      setChanging(false);
    }
  }

  return (
    <section className="card-dark rise rise-2 p-4" aria-label={`Game running on ${props.tableName}`}>
      <div className="mb-3 flex items-center justify-between gap-3 px-1">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <span className="live-dot" aria-hidden />
          {exhausted ? "Credit used up — stopping" : billable ? "Game running" : "Tournament match"}
        </p>
        <div className="text-right">
          <p className="font-display text-lg font-semibold">{props.tableName}</p>
          {props.gameName && <p className="eyebrow text-coffee-500">{props.gameName}</p>}
        </div>
      </div>

      <MiniTable look={props.lightOn ? "lit" : "dim"}>
        <div className="px-3 py-7 text-center">
          <p className="digits text-[clamp(2.6rem,13vw,3.5rem)] font-semibold leading-none" role="timer" aria-live="off">
            {formatClock(elapsedSeconds)}
          </p>
          <p className="eyebrow mt-3 text-cloth/80">Started {formatTime(startedMs)}</p>
          <p className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-coffee-900/10 bg-black/25 px-2.5 py-1 text-xs font-semibold text-cloth/85">
            <Icon name="bulb" className={`h-4 w-4 ${props.lightOn ? "text-amber-300" : "text-cloth/60"}`} />
            Table light {props.lightOn ? "on" : "off"}
          </p>
        </div>
      </MiniTable>

      {billable && totalMs > 0 && (
        <div className="mt-4 px-1">
          <div className="flex items-center justify-between gap-2">
            <p className="eyebrow text-coffee-500">Credit used</p>
            <p className="num text-xs font-semibold text-coffee-900/85">{Math.round(usedFrac * 100)}%</p>
          </div>
          <div
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-coffee-900/10"
            role="progressbar"
            aria-label="Credit used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(usedFrac * 100)}
          >
            <div
              className={`h-full w-full origin-left rounded-full transition-transform duration-300 ease-linear ${
                runningLow || exhausted ? "bg-cue-400" : "bg-brand-500"
              }`}
              style={{ transform: `scaleX(${usedFrac})` }}
            />
          </div>
        </div>
      )}

      <dl className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-cream-100 px-3 py-3">
          <dt className="eyebrow text-coffee-500">Bill so far</dt>
          <dd className="mt-1 num font-display text-2xl font-semibold text-brand-500">{formatPaise(bill)}</dd>
        </div>
        <div className={`rounded-xl px-3 py-3 ${runningLow ? "bg-cue-500/10" : "bg-cream-100"}`}>
          <dt className="eyebrow text-coffee-500">{billable ? "Auto-stop at" : "Per-minute charge"}</dt>
          {billable && Number.isFinite(stopMs) ? (
            <dd className="num mt-1 text-lg font-semibold leading-tight">
              {formatTime(stopMs)}
              <span className={`block text-xs font-medium ${runningLow ? "text-cue-600" : "text-coffee-500"}`}>
                {exhausted ? "time is up" : `${formatMinutes(minutesLeft ?? 0)} left`}
              </span>
            </dd>
          ) : (
            <dd className="num mt-1 text-lg font-semibold leading-tight">
              {billable ? `${formatPaiseShort(props.ratePerMinPaise)}/min` : "None — tournament play"}
              <span className="block text-xs font-medium text-coffee-500">
                {billable ? "no auto-stop soon" : "entry fee covers this match"}
              </span>
            </dd>
          )}
        </div>
      </dl>

      {billable && (
        <div className="mt-3 rounded-xl bg-cream-100 px-3 py-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold">
              {props.playerCount} {props.playerCount === 1 ? "player" : "players"} · {formatPaiseShort(props.ratePerMinPaise)}/min
            </p>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className="btn btn-outline-dark btn-sm !min-h-10 !w-10 !rounded-full !px-0"
                disabled={changing || props.playerCount <= 1}
                onClick={() => void changePlayers(props.playerCount - 1)}
                aria-label="One player left"
              >
                <Icon name="minus" className="h-4 w-4" />
              </button>
              <button
                type="button"
                className="btn btn-outline-dark btn-sm !min-h-10 !w-10 !rounded-full !px-0"
                disabled={changing || props.playerCount >= props.maxPlayers}
                onClick={() => void changePlayers(props.playerCount + 1)}
                aria-label="One more player joined"
              >
                <Icon name="plus" className="h-4 w-4" />
              </button>
            </div>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-coffee-500">
            Someone else playing? Tap + — each extra player adds the table&apos;s extra-player charge per minute from
            the next minute.
          </p>
          {changeError && (
            <p role="alert" className="mt-2 text-xs font-semibold text-cue-600">
              {changeError}
            </p>
          )}
          {changing && <p className="mt-2 text-xs text-coffee-500">Updating rate…</p>}
        </div>
      )}

      <form method="post" action="/api/members/game/stop" className="mt-4">
        <input type="hidden" name={CSRF_FIELD} value={props.csrf} />
        <input type="hidden" name="sessionId" value={props.sessionId} />
        <PendingButton className="btn btn-stop w-full text-base" pendingLabel="Stopping…">
          Stop game{billable ? ` · pay ${formatPaise(bill)}` : ""}
        </PendingButton>
      </form>

      <p className="mt-3 px-1 text-xs leading-relaxed text-coffee-500">
        The timer runs on the club&apos;s server and the table light stays on while you play. You can close this page:
        the game keeps running and stops by itself when your credit runs out.
      </p>
    </section>
  );
}
