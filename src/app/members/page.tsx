import type { Metadata } from "next";
import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Icon } from "@/components/Icon";
import { Notice } from "@/components/Notice";
import { PendingButton } from "@/components/PendingButton";
import { MiniTable } from "@/components/SnookerArt";
import { autoStopAtMs, maxAffordableMinutes, requiredBalanceToStart } from "@/lib/billing";
import { formatMinutes, formatTime } from "@/lib/format";
import { formatPaise, formatPaiseShort } from "@/lib/money";
import { csrfToken, requireMember } from "@/lib/security/auth";
import { CSRF_FIELD } from "@/lib/security/constants";
import { dbNowMs, getRunningGameForMember, listTablesWithGames, sweepExpiredGames } from "@/lib/services/games";
import { listBills } from "@/lib/services/reports";
import { getSettings } from "@/lib/services/settings";
import { LiveGame } from "./LiveGame";
import { MemberShell, errorMessage, noticeMessage, one, type SearchParams } from "./_ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tables" };

const RECENT_BILL_WINDOW_MS = 15 * 60_000;

export default async function MembersHomePage({ searchParams }: { searchParams: SearchParams }) {
  // Settle any game that has run out of credit before reading balances and tables.
  await sweepExpiredGames();
  const auth = await requireMember();
  const { member } = auth;
  const params = await searchParams;

  const [club, game, tableList, lastBills, nowMs, token] = await Promise.all([
    getSettings(),
    getRunningGameForMember(member.id),
    listTablesWithGames(),
    listBills({ memberId: member.id, pageSize: 1 }),
    dbNowMs(),
    csrfToken(auth.csrfBinding),
  ]);

  // Only table names and availability are rendered — never who is playing.
  const openTables = tableList
    .filter((table) => table.isActive || table.game)
    .map((table) => ({ id: table.id, name: table.name, busy: table.game !== null }));
  const freeCount = openTables.filter((table) => !table.busy).length;

  const required = requiredBalanceToStart(club.minBalancePaise, club.hourlyRatePaise);
  const canStart = member.creditPaise >= required;
  const playMinutes = maxAffordableMinutes(member.creditPaise, club.hourlyRatePaise);
  const rateLabel = `${formatPaiseShort(club.hourlyRatePaise)} per hour`;

  const errorCode = one(params.e);
  const error =
    errorCode === "low_credit"
      ? `You need at least ${formatPaise(required)} of credit to start a game.`
      : errorMessage(errorCode);
  const notice = noticeMessage(one(params.ok));

  const lastBill = lastBills.rows[0];
  const showLastBill = !game && lastBill && nowMs - lastBill.endedAt.getTime() < RECENT_BILL_WINDOW_MS;

  return (
    <MemberShell name={member.name} csrf={token} active="tables">
      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}

      <section className="card-dark rise p-5" aria-label="Your credit">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="eyebrow text-chalk-dim">Your credit</p>
            <p className="mt-1.5 font-display text-[2.75rem] font-semibold leading-none tracking-tight text-brass-300">
              {formatPaise(member.creditPaise)}
            </p>
          </div>
          <Icon name="wallet" className="h-6 w-6 text-brass-400/80" />
        </div>
        <p className="mt-3 text-sm text-chalk-dim">
          {game
            ? "A game is running. It is billed when it stops."
            : canStart
              ? `Enough for about ${formatMinutes(playMinutes)} at ${rateLabel}.`
              : `You need at least ${formatPaise(required)} to start a game.`}
        </p>
      </section>

      {game ? (
        <LiveGame
          sessionId={game.sessionId}
          tableName={game.tableName}
          startedAt={game.startedAt.toISOString()}
          serverNow={new Date(nowMs).toISOString()}
          autoStopAt={new Date(
            autoStopAtMs(game.startedAt.getTime(), member.creditPaise, game.ratePaisePerHour),
          ).toISOString()}
          ratePaisePerHour={game.ratePaisePerHour}
          creditPaise={member.creditPaise}
          csrf={token}
        />
      ) : (
        <>
          {!canStart && (
            <Notice tone="warn">
              Pay the owner to top up your credit. Your new balance appears here by itself — no need to reload.
            </Notice>
          )}

          {showLastBill && (
            <Link
              href={`/members/bills/${lastBill.id}`}
              className="card-dark flex items-center justify-between gap-3 p-4 transition hover:border-brass-400/50"
            >
              <span className="min-w-0">
                <span className="eyebrow text-chalk-dim">Last game</span>
                <span className="mt-0.5 block truncate text-sm">
                  {lastBill.tableName} · {formatMinutes(lastBill.billedMinutes)} · ended {formatTime(lastBill.endedAt)}
                  {lastBill.stopReason === "credit_exhausted" ? " · stopped automatically" : ""}
                </span>
              </span>
              <span className="flex flex-none items-center gap-1 font-display text-lg font-semibold text-brass-300">
                {formatPaise(lastBill.amountPaise)}
                <Icon name="chevron-right" className="h-4 w-4" />
              </span>
            </Link>
          )}

          <section className="rise rise-2" aria-labelledby="tables-heading">
            <div className="mb-3 flex items-end justify-between gap-3">
              <h2 id="tables-heading" className="font-display text-xl font-semibold">
                Pick a table
              </h2>
              <p className="text-sm text-chalk-dim">
                {freeCount} of {openTables.length} free
              </p>
            </div>

            {openTables.length === 0 ? (
              <Notice tone="info">No tables are open right now. Please check back soon.</Notice>
            ) : (
              <ul className="grid grid-cols-2 gap-x-3 gap-y-5">
                {openTables.map((table) => (
                  <li key={table.id}>
                    <MiniTable look={table.busy ? "dim" : "lit"}>
                      <div className="flex aspect-[2/1] flex-col items-center justify-center px-2 text-center">
                        <span className="font-display text-lg font-semibold leading-tight">{table.name}</span>
                        <span className="eyebrow mt-1">{table.busy ? "In use" : "Free"}</span>
                      </div>
                    </MiniTable>
                    {table.busy ? (
                      <p className="mt-2 flex min-h-12 items-center justify-center rounded-[0.9rem] border border-white/10 text-sm font-semibold text-chalk-dim">
                        In use
                      </p>
                    ) : (
                      <form method="post" action="/members/game/start" className="mt-2">
                        <input type="hidden" name={CSRF_FIELD} value={token} />
                        <input type="hidden" name="tableId" value={table.id} />
                        <PendingButton className="btn btn-brass w-full" pendingLabel="Starting…" disabled={!canStart}>
                          Start
                        </PendingButton>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <AutoRefresh seconds={10} />
        </>
      )}

      <p className="px-1 text-xs leading-relaxed text-chalk-dim">
        Billed per minute at {rateLabel}; every started minute counts. A game stops by itself when your credit runs
        out.
      </p>
    </MemberShell>
  );
}
