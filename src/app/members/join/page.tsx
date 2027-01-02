import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AutoRefresh } from "@/components/AutoRefresh";
import { gameIconFor, Icon } from "@/components/Icon";
import { Notice } from "@/components/Notice";
import { PendingButton } from "@/components/PendingButton";
import { effectiveRatePerMin, requiredBalanceToStart } from "@/lib/billing";
import { formatPaise, formatPaiseShort } from "@/lib/money";
import { csrfToken, getMemberAuth } from "@/lib/security/auth";
import { CSRF_FIELD } from "@/lib/security/constants";
import { getRunningGameForMember, listTablesWithGames, type GameSlot } from "@/lib/services/games";
import { getSettings } from "@/lib/services/settings";
import { MemberShell, one, type SearchParams } from "../_ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Join table" };

const JOIN_ERRORS: Record<string, string> = {
  csrf: "Security check failed, so nothing changed. Please try again.",
  table_full: "All slots on this table are taken right now.",
  member_busy: "You already have a game running on another table.",
  low_credit: "You need more credit to take a slot. Ask the desk to top up your account.",
  table_unavailable: "That table is not available right now.",
  game_unavailable: "That game is off right now. Please ask the desk.",
  no_game: "You have no game running.",
};

/** Slot rows shared by the free/running states of the QR join page. */
function SlotRows({ slots }: { slots: GameSlot[] }) {
  if (slots.length === 0) return null;
  return (
    <ul className="mt-3 space-y-1.5">
      {slots.map((slot, index) => (
        <li key={`${slot.memberId ?? "guest"}-${index}`} className="flex items-center gap-2.5 text-sm">
          <span className="grid size-7 flex-none place-items-center rounded-full border border-brand-500/30 bg-brand-500/10 text-xs font-bold text-brand-600" aria-hidden>
            {(slot.name.trim()[0] ?? "?").toUpperCase()}
          </span>
          <span className="min-w-0 flex-1 truncate font-medium">{slot.name || `Player ${index + 1}`}</span>
          <span className="flex-none text-xs text-coffee-500">Slot {index + 1}</span>
          {slot.isPayer ? (
            <span className="eyebrow flex-none rounded-full bg-brand-500 px-2 py-0.5 text-[0.6rem] text-white">Payer</span>
          ) : slot.isYou ? (
            <span className="eyebrow flex-none rounded-full border border-coffee-900/20 px-2 py-0.5 text-[0.6rem] text-coffee-700">You</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * Landing page for a table's QR code (stuck by the table/PS station).
 * Member scans → logs in (returns here) → starts the game as slot 1, or
 * takes the next free slot on the running game. Max slots = the game's
 * max players setting.
 */
export default async function JoinTablePage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const tableId = Number(one(params.table));
  if (!Number.isInteger(tableId) || tableId < 1) redirect("/members");
  const joinPath = `/members/join?table=${tableId}`;

  const auth = await getMemberAuth();
  if (!auth) redirect(`/members/login?next=${encodeURIComponent(joinPath)}`);
  const member = auth.member;

  const [club, tables, running] = await Promise.all([
    getSettings(),
    listTablesWithGames(),
    getRunningGameForMember(member.id),
  ]);
  const token = await csrfToken(auth.csrfBinding);
  const table = tables.find((t) => t.id === tableId);
  const errorCode = one(params.e);
  const error = errorCode ? (JOIN_ERRORS[errorCode] ?? "Could not do that. Please try again.") : null;

  const inThisGame = running?.tableId === tableId;
  const displaySlots: GameSlot[] = inThisGame
    ? running.slots
    : (table?.game?.slots ?? []).map((s) => ({ memberId: null, name: s.name, isPayer: s.isPayer }));
  const baseRate = table
    ? effectiveRatePerMin(
        {
          baseRatePerMinPaise: table.ratePerMinPaise,
          extraPlayerRatePerMinPaise: table.extraPlayerRatePerMinPaise,
          extraPlayerChargeEnabled: table.extraPlayerChargeEnabled,
          basePlayers: table.basePlayers,
        },
        table.pricing.base_players,
      )
    : 0;
  const requiredToStart = requiredBalanceToStart(club.minBalancePaise, baseRate);
  const canAffordStart = member.creditPaise >= requiredToStart;
  const canAffordJoin = member.creditPaise >= club.minBalancePaise;
  const tableFull = !!table && displaySlots.length >= table.maxPlayers;

  return (
    <MemberShell name={member.name} csrf={token} active="tables">
      {error && <Notice tone="error">{error}</Notice>}

      {!table ? (
        <section className="card-dark p-5 text-center">
          <p className="font-display text-xl font-semibold">This table doesn&apos;t exist</p>
          <p className="mt-1 text-sm text-coffee-500">The QR code may be old. Ask the desk for the right one.</p>
          <Link href="/members" className="btn btn-brass mt-4 w-full">
            Go to tables
          </Link>
        </section>
      ) : (
        <section className="card-dark rise p-5" aria-labelledby="join-heading">
          <div className="flex items-start justify-between gap-3">
            <span className="grid size-11 flex-none place-items-center rounded-full border border-brand-500/25 bg-brand-500/10 text-brand-500" aria-hidden>
              <Icon name={gameIconFor(table.gameName)} className="h-6 w-6" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="eyebrow text-coffee-500">{table.gameName ?? "Table"}</p>
              <h1 id="join-heading" className="truncate font-display text-2xl font-semibold leading-tight">
                {table.name}
              </h1>
              <p className="text-sm text-coffee-500">
                {formatPaiseShort(baseRate)}/min · base {table.pricing.base_players} players · slots {displaySlots.length}/{table.maxPlayers}
              </p>
            </div>
          </div>

          {!table.isActive ? (
            <Notice tone="error" className="mt-4">
              This table is closed right now. Please pick another table inside the app.
            </Notice>
          ) : !table.gameActive ? (
            <Notice tone="error" className="mt-4">
              This game is off right now — please ask the desk to switch it on.
            </Notice>
          ) : inThisGame ? (
            <>
              <Notice tone="success" className="mt-4">
                You&apos;re in this game! Slot {displaySlots.findIndex((s) => s.isYou) + 1} is yours.
              </Notice>
              <SlotRows slots={displaySlots} />
              <Link href="/members" className="btn btn-brass mt-4 w-full">
                Open my game
              </Link>
            </>
          ) : running ? (
            <>
              <Notice tone="warn" className="mt-4">
                You already have a game running on {running.tableName}. Finish it before joining another table.
              </Notice>
              <SlotRows slots={displaySlots} />
              <Link href="/members" className="btn btn-outline-dark mt-4 w-full">
                Open my game
              </Link>
            </>
          ) : !table.game ? (
            <>
              <p className="mt-4 text-sm leading-relaxed text-coffee-500">
                This table is free. Start it and take <span className="font-semibold text-coffee-900">slot 1</span> — the
                light comes on and timing starts. Friends can scan the same QR to take the next slots.
              </p>
              <form method="post" action="/api/members/game/join" className="mt-4">
                <input type="hidden" name={CSRF_FIELD} value={token} />
                <input type="hidden" name="tableId" value={table.id} />
                <PendingButton className="btn btn-brass w-full text-base" pendingLabel="Starting… (light on)" disabled={!canAffordStart}>
                  Start &amp; take slot 1
                </PendingButton>
              </form>
              {!canAffordStart && (
                <p className="mt-2 text-center text-xs text-coffee-500">
                  Needs {formatPaise(requiredToStart)} credit — ask the desk to top up.
                </p>
              )}
            </>
          ) : (
            <>
              <p className="mt-4 text-sm leading-relaxed text-coffee-500">
                Game is on. Slots filled: <span className="font-semibold text-coffee-900">{displaySlots.length}/{table.maxPlayers}</span>.
                Take the next slot — timing is already running.
              </p>
              <SlotRows slots={displaySlots} />
              <form method="post" action="/api/members/game/join" className="mt-4">
                <input type="hidden" name={CSRF_FIELD} value={token} />
                <input type="hidden" name="tableId" value={table.id} />
                <PendingButton className="btn btn-brass w-full text-base" pendingLabel="Joining…" disabled={tableFull || !canAffordJoin}>
                  {tableFull ? `All ${table.maxPlayers} slots taken` : `Take slot ${displaySlots.length + 1}`}
                </PendingButton>
              </form>
              {!canAffordJoin ? (
                <p className="mt-2 text-center text-xs text-coffee-500">
                  Joining needs {formatPaise(club.minBalancePaise)} credit — ask the desk to top up.
                </p>
              ) : (
                <p className="mt-2 text-center text-xs leading-relaxed text-coffee-500">
                  The bill goes to slot 1 (the payer). Slots beyond the base {table.pricing.base_players} players add{" "}
                  {table.extraPlayerChargeEnabled && table.extraPlayerRatePerMinPaise > 0
                    ? `${formatPaiseShort(table.extraPlayerRatePerMinPaise)}/min each`
                    : "no extra charge"}
                  .
                </p>
              )}
            </>
          )}
        </section>
      )}

      <AutoRefresh seconds={10} />
    </MemberShell>
  );
}
