import type { Metadata } from "next";
import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Fragment } from "react";
import { gameIconFor, Icon, type IconName } from "@/components/Icon";
import { Notice } from "@/components/Notice";
import { PendingButton } from "@/components/PendingButton";
import { MiniTable } from "@/components/SnookerArt";
import { effectiveRatePerMin, maxAffordableMinutes, requiredBalanceToStart } from "@/lib/billing";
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

function rateFor(pricing: { base_rate_per_min_paise: number; extra_player_rate_per_min_paise: number; extra_player_charge_enabled: boolean; base_players: number }, players: number): number {
  return effectiveRatePerMin(
    {
      baseRatePerMinPaise: pricing.base_rate_per_min_paise,
      extraPlayerRatePerMinPaise: pricing.extra_player_rate_per_min_paise,
      extraPlayerChargeEnabled: pricing.extra_player_charge_enabled,
      basePlayers: pricing.base_players,
    },
    players,
  );
}

export default async function MembersHomePage({ searchParams }: { searchParams: SearchParams }) {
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

  // Only table names, availability, lights and rates are rendered — never who is playing.
  const openTables = tableList.filter((table) => table.isActive || table.game);
  const freeCount = openTables.filter((table) => !table.game).length;

  const clubBaseRate = rateFor(
    {
      base_rate_per_min_paise: club.ratePerMinPaise,
      extra_player_rate_per_min_paise: club.extraPlayerRatePerMinPaise,
      extra_player_charge_enabled: club.extraPlayerChargeEnabled,
      base_players: club.basePlayers,
    },
    club.basePlayers,
  );
  const playMinutes = maxAffordableMinutes(member.creditPaise, clubBaseRate);
  const rateLabel = `${formatPaiseShort(club.ratePerMinPaise)}/min for ${club.basePlayers} players${
    club.extraPlayerChargeEnabled ? `, +${formatPaiseShort(club.extraPlayerRatePerMinPaise)}/min per extra player` : ""
  }`;

  const errorCode = one(params.e);
  const error = errorMessage(errorCode);
  const notice = noticeMessage(one(params.ok));

  const lastBill = lastBills.rows[0];
  const showLastBill = !game && lastBill && nowMs - lastBill.endedAt.getTime() < RECENT_BILL_WINDOW_MS;

  // Tables grouped by the game they host (Snooker, Pool, PlayStation, Chess…),
  // ordered by the game's sort order then table position.
  const sortedTables = [...openTables].sort(
    (a, b) => a.gameSortOrder - b.gameSortOrder || (a.gameId ?? 0) - (b.gameId ?? 0) || a.position - b.position,
  );
  const tableGroups = (() => {
    const groups: Array<{
      key: string;
      gameName: string;
      icon: IconName;
      tables: typeof sortedTables;
      minRate: number;
      freeCount: number;
    }> = [];
    for (const table of sortedTables) {
      const key = table.gameId !== null ? `game-${table.gameId}` : "no-game";
      let group = groups.find((g) => g.key === key);
      if (!group) {
        group = {
          key,
          gameName: table.gameName ?? "Other games",
          icon: gameIconFor(table.gameName),
          tables: [],
          minRate: Number.POSITIVE_INFINITY,
          freeCount: 0,
        };
        groups.push(group);
      }
      group.tables.push(table);
      group.minRate = Math.min(group.minRate, table.ratePerMinPaise);
      if (!table.game) group.freeCount += 1;
    }
    return groups;
  })();

  return (
    <MemberShell name={member.name} csrf={token} active="tables">
      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}

      <section className="card-dark rise p-5" aria-label="Your credit">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="eyebrow text-coffee-500">Your credit</p>
            <p className="mt-1.5 font-display text-[2.75rem] font-semibold leading-none tracking-tight tabular-nums text-brand-500">
              {formatPaise(member.creditPaise)}
            </p>
          </div>
          <span className="grid size-11 flex-none place-items-center rounded-full border border-brand-500/25 bg-brand-500/10" aria-hidden>
            <Icon name="wallet" className="h-5 w-5 text-brand-500" />
          </span>
        </div>
        <p className="mt-3 text-sm text-coffee-500">
          {game
            ? "A game is running. It is billed when it stops — and the table light is on."
            : member.creditPaise >= club.minBalancePaise
              ? `Enough for about ${formatMinutes(playMinutes)} at the club rate (${rateLabel}).`
              : `You need at least ${formatPaise(club.minBalancePaise)} of credit to start a game.`}
        </p>
        <div className="mt-3 flex gap-2">
          <Link href="/members/cafe" className="btn btn-outline-dark btn-sm flex-1">
            <Icon name="cup" className="h-4 w-4" /> Order from the cafe
          </Link>
          <Link href="/members/tournaments" className="btn btn-outline-dark btn-sm flex-1">
            <Icon name="trophy" className="h-4 w-4" /> Tournaments
          </Link>
        </div>
      </section>

      {game ? (
        <LiveGame
          sessionId={game.sessionId}
          tableName={game.tableName}
          startedAt={game.startedAtIso}
          serverNow={new Date(nowMs).toISOString()}
          autoStopAt={game.autoStopAt}
          segments={game.segments}
          ratePerMinPaise={game.ratePerMinPaise}
          playerCount={game.playerCount}
          maxPlayers={game.pricing?.max_players ?? club.maxPlayers}
          creditPaise={member.creditPaise}
          kind={game.kind}
          lightOn={game.lightOn}
          gameName={game.gameName}
          csrf={token}
        />
      ) : (
        <>
          {member.creditPaise < club.minBalancePaise && (
            <Notice tone="warn">
              Pay the owner to top up your credit. Your new balance appears here by itself — no need to reload.
            </Notice>
          )}

          {showLastBill && (
            <Link
              href={`/members/bills/${lastBill.id}`}
              className="card-dark flex items-center justify-between gap-3 p-4 transition hover:border-brand-500/50"
            >
              <span className="min-w-0">
                <span className="eyebrow text-coffee-500">Last game</span>
                <span className="mt-0.5 block truncate text-sm">
                  {lastBill.tableName} · {formatMinutes(lastBill.billedMinutes)} · ended {formatTime(lastBill.endedAt)}
                  {lastBill.stopReason === "credit_exhausted" ? " · stopped automatically" : ""}
                </span>
              </span>
              <span className="flex flex-none items-center gap-1 font-display text-lg font-semibold tabular-nums text-brand-500">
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
              <p className="inline-flex items-center gap-1.5 rounded-full border border-coffee-900/10 bg-cream-100 px-2.5 py-1 text-xs font-semibold text-coffee-500">
                <span className={`h-1.5 w-1.5 rounded-full ${freeCount > 0 ? "bg-emerald-500" : "bg-cue-400"}`} aria-hidden />
                {freeCount} of {openTables.length} free
              </p>
            </div>

            {openTables.length === 0 ? (
              <div className="card-dark rise p-6 text-center">
                <span className="mx-auto grid size-12 place-items-center rounded-full border border-coffee-900/10 bg-cream-100 text-brand-500" aria-hidden>
                  <Icon name="tables" className="h-6 w-6" />
                </span>
                <p className="mt-3 font-display text-lg font-semibold">No tables open right now</p>
                <p className="mx-auto mt-1 max-w-[16rem] text-sm text-coffee-500">
                  Every table is closed or in use. This page refreshes itself every 10 seconds — no need to reload.
                </p>
              </div>
            ) : (
              <ul className="grid grid-cols-2 gap-x-3 gap-y-5">
                {tableGroups.map((group) => (
                  <Fragment key={group.key}>
                    <li className="col-span-2 flex items-center gap-2.5 pt-1">
                      <span className="grid size-9 flex-none place-items-center rounded-full border border-brand-500/25 bg-brand-50 text-brand-600" aria-hidden>
                        <Icon name={group.icon} className="h-5 w-5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-display text-base font-semibold leading-tight">{group.gameName}</span>
                        <span className="block text-xs text-coffee-500">
                          from {formatPaiseShort(group.minRate)}/min · {group.freeCount} of {group.tables.length} free
                        </span>
                      </span>
                    </li>
                    {group.tables.map((table) => {
                      const busy = table.game !== null;
                      const gameOff = !busy && !table.gameActive;
                  const baseRate = rateFor(table.pricing, table.pricing.base_players);
                  const required = requiredBalanceToStart(club.minBalancePaise, baseRate);
                  const canAfford = member.creditPaise >= required;
                  const playerOptions = Array.from({ length: table.maxPlayers }, (_, i) => i + 1);
                  return (
                    <li key={table.id}>
                      <MiniTable look={table.lightOn ? "lit" : busy ? "lit" : gameOff ? "closed" : "dim"} className="transition-transform duration-200 hover:-translate-y-0.5">
                        <div className="flex aspect-[2/1] flex-col items-center justify-center px-2 text-center">
                          <span className="font-display text-lg font-semibold leading-tight">{table.name}</span>
                          <span className="eyebrow mt-1">{busy ? "In use · light on" : gameOff ? "Unavailable" : table.lightOn ? "Light on" : "Free"}</span>
                          {!busy && !gameOff && (
                            <span className="mt-1 text-[0.7rem] font-semibold text-cloth/85">
                              {formatPaiseShort(baseRate)}/min · {table.pricing.base_players} players
                              {table.pricing.extra_player_charge_enabled && table.pricing.extra_player_rate_per_min_paise > 0
                                ? ` · +${formatPaiseShort(table.pricing.extra_player_rate_per_min_paise)}/min extra`
                                : ""}
                            </span>
                          )}
                        </div>
                      </MiniTable>
                      {busy || gameOff ? (
                        <p className="mt-2 flex min-h-12 items-center justify-center rounded-[0.9rem] border border-coffee-900/10 text-sm font-semibold text-coffee-500">
                          {busy ? "In use" : "Unavailable"}
                        </p>
                      ) : (
                        <form method="post" action="/api/members/game/start" className="mt-2 space-y-1.5">
                          <input type="hidden" name={CSRF_FIELD} value={token} />
                          <input type="hidden" name="tableId" value={table.id} />
                          <label className="block">
                            <span className="sr-only">Players on {table.name}</span>
                            <select name="playerCount" defaultValue={table.pricing.base_players} className="field-dark !min-h-11 text-sm" aria-label={`Players on ${table.name}`}>
                              {playerOptions.map((n) => (
                                <option key={n} value={n}>
                                  {n} {n === 1 ? "player" : "players"} · {formatPaiseShort(rateFor(table.pricing, n))}/min
                                </option>
                              ))}
                            </select>
                          </label>
                          <PendingButton className="btn btn-brass w-full" pendingLabel="Starting… (lights on)" disabled={!canAfford}>
                            Start
                          </PendingButton>
                          {!canAfford && <p className="text-center text-[0.7rem] text-coffee-500">Needs {formatPaise(required)} credit</p>}
                        </form>
                      )}
                        </li>
                      );
                    })}
                  </Fragment>
                ))}
              </ul>
            )}
          </section>

          <AutoRefresh seconds={10} />
        </>
      )}

      <p className="px-1 text-xs leading-relaxed text-coffee-500">
        Billed per minute ({rateLabel}); every started minute counts. Pressing Start switches the table light on;
        stopping switches it off. A game also stops by itself when your credit runs out.
      </p>
    </MemberShell>
  );
}
