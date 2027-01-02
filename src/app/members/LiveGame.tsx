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

export interface LiveGameSlot {
  memberId: number | null;
  name: string;
  isPayer: boolean;
  isYou?: boolean;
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
  slots?: LiveGameSlot[];
  isPayer?: boolean;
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
  const isPayer = props.isPayer ?? true;
  const slots = props.slots ?? [];
  const guestCount = slots.filter((s) => s.memberId === null).length;
  const payerName = slots.find((s) => s.isPayer)?.name;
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
          {exhausted ? "Credit used up — stopping" : billable ? (isPayer ? "Game running" : "You're in this game") : "Tournament match"}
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

      {isPayer && billable && totalMs > 0 && (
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

      {billable && slots.length > 0 && (
        <div className="mt-3 rounded-xl bg-cream-100 px-3 py-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold">
              Slots · {slots.length}/{props.maxPlayers}
            </p>
            <p className="num text-xs font-semibold text-coffee-500">{formatPaiseShort(props.ratePerMinPaise)}/min</p>
          </div>
          <ul className="mt-2.5 space-y-1.5">
            {slots.map((slot, index) => (
              <li key={`${slot.memberId ?? "guest"}-${index}`} className="flex items-center gap-2.5 text-sm">
                <span className="grid size-7 flex-none place-items-center rounded-full border border-brand-500/30 bg-brand-500/10 text-xs font-bold text-brand-600" aria-hidden>
                  {(slot.name.trim()[0] ?? "?").toUpperCase()}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">{slot.name || `Player ${index + 1}`}</span>
                {slot.isPayer ? (
                  <span className="eyebrow flex-none rounded-full bg-brand-500 px-2 py-0.5 text-[0.6rem] text-white">Payer</span>
                ) : slot.isYou ? (
                  <span className="eyebrow flex-none rounded-full border border-coffee-900/20 px-2 py-0.5 text-[0.6rem] text-coffee-700">You</span>
                ) : slot.memberId === null ? (
                  <span className="eyebrow flex-none text-[0.6rem] text-coffee-500">Guest</span>
                ) : null}
                {isPayer && !slot.isPayer && slot.memberId !== null && (
                  <form method="post" action="/api/members/game/remove-slot">
                    <input type="hidden" name={CSRF_FIELD} value={props.csrf} />
                    <input type="hidden" name="sessionId" value={props.sessionId} />
                    <input type="hidden" name="memberId" value={slot.memberId} />
                    <button type="submit" className="grid size-8 flex-none place-items-center rounded-full border border-coffee-900/15 text-coffee-700 transition hover:border-cue-500/50 hover:text-cue-600" aria-label={`Remove ${slot.name} from this table`}>
                      <Icon name="x" className="h-3.5 w-3.5" />
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
          {isPayer ? (
            <div className="mt-3 flex items-center justify-between gap-3 border-t border-coffee-900/10 pt-3">
              <p className="text-xs leading-relaxed text-coffee-500">
                Friends scan the table&apos;s QR code to take a slot themselves. Guest players without the app count too.
              </p>
              <div className="flex flex-none items-center gap-1.5">
                <button
                  type="button"
                  className="btn btn-outline-dark btn-sm !min-h-10 !w-10 !rounded-full !px-0"
                  disabled={changing || guestCount === 0}
                  onClick={() => void changePlayers(slots.length - 1)}
                  aria-label="Remove guest player"
                >
                  <Icon name="minus" className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  className="btn btn-outline-dark btn-sm !min-h-10 !w-10 !rounded-full !px-0"
                  disabled={changing || slots.length >= props.maxPlayers}
                  onClick={() => void changePlayers(slots.length + 1)}
                  aria-label="Add guest player"
                >
                  <Icon name="plus" className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : (
            <p className="mt-3 border-t border-coffee-900/10 pt-3 text-xs leading-relaxed text-coffee-500">
              You&apos;re in a slot — the bill goes to {payerName ?? "the payer"}. Leave anytime below; your slot frees up for the next player.
            </p>
          )}
          {changeError && (
            <p role="alert" className="mt-2 text-xs font-semibold text-cue-600">
              {changeError}
            </p>
          )}
          {changing && <p className="mt-2 text-xs text-coffee-500">Updating rate…</p>}
        </div>
      )}

      {isPayer ? (
        <form method="post" action="/api/members/game/stop" className="mt-4">
          <input type="hidden" name={CSRF_FIELD} value={props.csrf} />
          <input type="hidden" name="sessionId" value={props.sessionId} />
          <PendingButton className="btn btn-stop w-full text-base" pendingLabel="Stopping…">
            Stop game{billable ? ` · pay ${formatPaise(bill)}` : ""}
          </PendingButton>
        </form>
      ) : (
        <form method="post" action="/api/members/game/leave" className="mt-4">
          <input type="hidden" name={CSRF_FIELD} value={props.csrf} />
          <input type="hidden" name="sessionId" value={props.sessionId} />
          <PendingButton className="btn btn-outline-dark w-full text-base" pendingLabel="Leaving…">
            Leave this table
          </PendingButton>
        </form>
      )}

      <p className="mt-3 px-1 text-xs leading-relaxed text-coffee-500">
        {isPayer
          ? "The timer runs on the club's server and the table light stays on while you play. You can close this page: the game keeps running and stops by itself when your credit runs out."
          : `The timer runs on the club's server. ${payerName ?? "The payer"} is paying for this table until they stop the game or their credit runs out.`}
      </p>
    </section>
  );
}
