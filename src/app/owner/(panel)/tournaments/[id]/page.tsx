import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Notice } from "@/components/Notice";
import { PendingButton } from "@/components/PendingButton";
import { formatDateTime } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import { csrfToken, requireOwner } from "@/lib/security/auth";
import { CSRF_FIELD } from "@/lib/security/constants";
import { listTablesWithGames } from "@/lib/services/games";
import { getTournamentDetail } from "@/lib/services/tournaments";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tournament" };

const ERRORS: Record<string, string> = {
  csrf: "Security check failed, so nothing was changed. Reload and try again.",
  invalid: "That did not work. Check the details and try again.",
  not_enough_players: "At least 2 registered players are needed.",
  already_generated: "The bracket/fixtures are already generated.",
  players_not_ready: "Both players must be decided before this match can start.",
  invalid_winner: "Pick one of the two players as the winner.",
  already_completed: "That match is already finished.",
  no_prize: "There is no prize to pay (or no champion yet).",
  table_busy: "That table was just taken. Pick another table.",
  member_busy: "A player already has a game running. Stop it first.",
  low_credit: "A player does not have enough credit to start.",
  invalid_table: "Pick a table for this match.",
  not_found: "That was not found.",
  server: "Something went wrong. Please try again.",
};

function Hidden({ name, value, token }: { name: string; value: string | number; token: string }) {
  return (
    <>
      <input type="hidden" name={CSRF_FIELD} value={token} />
      <input type="hidden" name={name} value={value} />
    </>
  );
}

export default async function OwnerTournamentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ownerAuth = await requireOwner();
  const id = Number((await params).id);
  const qs = await searchParams;
  const code = Array.isArray(qs.e) ? qs.e[0] : qs.e;
  const error = code ? (ERRORS[code] ?? ERRORS.server) : null;
  const [detail, tables, token] = await Promise.all([
    Number.isInteger(id) && id > 0 ? getTournamentDetail(id) : Promise.resolve(null),
    listTablesWithGames(),
    csrfToken(ownerAuth.csrfBinding),
  ]);
  if (!detail) notFound();

  const { tournament, entries, matches, standings } = detail;
  const registered = entries.filter((e) => e.status === "registered");
  const hasMatches = matches.length > 0;
  const rounds = [...new Map(matches.map((m) => [m.roundName, matches.filter((x) => x.roundName === m.roundName)])).entries()];
  const champion = tournament.championMemberId ? entries.find((e) => e.memberId === tournament.championMemberId) : undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow text-felt-600">
            {tournament.format === "knockout" ? "Knockout" : "League"} · {tournament.status}
          </p>
          <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight">{tournament.name}</h1>
          <p className="mt-1 text-sm text-ink-soft">
            Entry {tournament.entryFeePaise > 0 ? formatPaise(tournament.entryFeePaise) : "free"}
            {tournament.prizePaise > 0 ? ` · prize ${formatPaise(tournament.prizePaise)}${tournament.prizePaid ? " (paid)" : ""}` : ""} ·{" "}
            {registered.length}/{tournament.maxPlayers} entered
            {tournament.scheduledAt ? ` · starts ${formatDateTime(tournament.scheduledAt)}` : ""}
          </p>
          {champion && (
            <p className="mt-2 text-sm font-semibold text-felt-700">🏆 Champion: {champion.memberName}</p>
          )}
        </div>
        <Link href="/owner/tournaments" className="btn btn-outline-light btn-sm">
          All tournaments
        </Link>
      </div>

      {error && (
        <Notice tone="error" theme="light">
          {error}
        </Notice>
      )}

      <section className="card-light p-5" aria-labelledby="t-actions-heading">
        <h2 id="t-actions-heading" className="font-display text-xl font-semibold tracking-tight">
          Tournament controls
        </h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {tournament.status === "open" && !hasMatches && (
            <>
              <form method="post" action={`/api/owner/tournaments/${tournament.id}/generate-${tournament.format === "knockout" ? "bracket" : "fixtures"}`}>
                <input type="hidden" name={CSRF_FIELD} value={token} />
                <PendingButton className="btn btn-felt btn-sm" pendingLabel="Generating…">
                  {tournament.format === "knockout" ? "Generate bracket & start" : "Generate league fixtures & start"}
                </PendingButton>
              </form>
              <form method="post" action={`/api/owner/tournaments/${tournament.id}/status`}>
                <Hidden name="status" value="draft" token={token} />
                <PendingButton className="btn btn-outline-light btn-sm" pendingLabel="Closing…">
                  Close registration
                </PendingButton>
              </form>
            </>
          )}
          {tournament.status === "draft" && (
            <form method="post" action={`/api/owner/tournaments/${tournament.id}/status`}>
              <Hidden name="status" value="open" token={token} />
              <PendingButton className="btn btn-felt btn-sm" pendingLabel="Opening…">
                Open registration
              </PendingButton>
            </form>
          )}
          {tournament.championMemberId && tournament.prizePaise > 0 && !tournament.prizePaid && (
            <form method="post" action={`/api/owner/tournaments/${tournament.id}/payout-prize`}>
              <input type="hidden" name={CSRF_FIELD} value={token} />
              <PendingButton className="btn btn-felt btn-sm" pendingLabel="Paying…">
                Pay prize {formatPaise(tournament.prizePaise)} to champion&apos;s credit
              </PendingButton>
            </form>
          )}
          {tournament.status !== "cancelled" && tournament.status !== "completed" && (
            <form method="post" action={`/api/owner/tournaments/${tournament.id}/status`}>
              <Hidden name="status" value="cancelled" token={token} />
              <PendingButton className="btn btn-danger-light btn-sm" pendingLabel="Cancelling…">
                Cancel tournament (refund entries)
              </PendingButton>
            </form>
          )}
        </div>
        <p className="mt-2 text-sm text-ink-soft">
          Starting a match switches its table light on; finishing switches it off. Tournament matches are not billed
          per minute (entry fee covers them).
        </p>
      </section>

      {standings.length > 0 && (
        <section className="card-light p-5" aria-labelledby="standings-heading">
          <h2 id="standings-heading" className="font-display text-xl font-semibold tracking-tight">
            League table
          </h2>
          <table className="mt-3 w-full text-left text-sm">
            <thead>
              <tr className="border-b border-paper-line text-xs text-ink-soft">
                <th className="py-2 font-semibold">#</th>
                <th className="py-2 font-semibold">Player</th>
                <th className="py-2 font-semibold">P</th>
                <th className="py-2 font-semibold">W</th>
                <th className="py-2 font-semibold">L</th>
                <th className="py-2 text-right font-semibold">Pts</th>
              </tr>
            </thead>
            <tbody>
              {standings.map((row, i) => (
                <tr key={row.memberId} className="border-b border-paper-line/60 last:border-0">
                  <td className="py-2">{i + 1}</td>
                  <td className="py-2 font-semibold">{row.memberName}</td>
                  <td className="py-2">{row.played}</td>
                  <td className="py-2">{row.won}</td>
                  <td className="py-2">{row.lost}</td>
                  <td className="py-2 text-right font-display font-semibold">{row.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {rounds.length > 0 && (
        <section aria-labelledby="matches-heading" className="space-y-4">
          <h2 id="matches-heading" className="font-display text-xl font-semibold tracking-tight">
            Matches
          </h2>
          {rounds.map(([roundName, roundMatches]) => (
            <div key={roundName} className="card-light p-5">
              <h3 className="eyebrow text-ink-soft">{roundName}</h3>
              <ul className="mt-2 divide-y divide-paper-line">
                {roundMatches.map((m) => (
                  <li key={m.id} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold">
                        {m.player1Label} <span className="font-normal text-ink-soft">vs</span> {m.player2Label}
                      </p>
                      <span className="eyebrow text-ink-soft">
                        {m.status === "completed"
                          ? `Done${m.winnerId ? ` · ${m.winnerId === m.player1Id ? m.player1Label : m.player2Label} won` : ""}${m.score1 !== null && m.score2 !== null ? ` ${m.score1}–${m.score2}` : ""}`
                          : m.status}
                      </span>
                    </div>
                    {m.status !== "completed" && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {m.status === "pending" && m.player1Id && m.player2Id && (
                          <form method="post" action={`/api/owner/tournaments/matches/${m.id}/start`} className="flex flex-wrap items-end gap-2">
                            <input type="hidden" name={CSRF_FIELD} value={token} />
                            <div>
                              <label htmlFor={`table-${m.id}`} className="label-light !mb-1 text-xs">
                                Table
                              </label>
                              <select id={`table-${m.id}`} name="tableId" required className="field-light !min-h-10 w-44" defaultValue={m.tableId ?? ""}>
                                <option value="" disabled>
                                  Pick a table
                                </option>
                                {tables.filter((t) => t.isActive && !t.game).map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name} (free)
                                  </option>
                                ))}
                              </select>
                            </div>
                            <PendingButton className="btn btn-felt btn-sm" pendingLabel="Starting (lights on)…">
                              Start match · lights on
                            </PendingButton>
                          </form>
                        )}
                        {m.status === "running" && (
                          <form method="post" action={`/api/owner/tournaments/matches/${m.id}/finish`} className="flex flex-wrap items-end gap-2">
                            <input type="hidden" name={CSRF_FIELD} value={token} />
                            <div>
                              <label htmlFor={`winner-${m.id}`} className="label-light !mb-1 text-xs">
                                Winner
                              </label>
                              <select id={`winner-${m.id}`} name="winnerId" required className="field-light !min-h-10 w-44">
                                <option value="" disabled>
                                  Pick winner
                                </option>
                                {m.player1Id && (
                                  <option value={m.player1Id}>{m.player1Label}</option>
                                )}
                                {m.player2Id && (
                                  <option value={m.player2Id}>{m.player2Label}</option>
                                )}
                              </select>
                            </div>
                            <div>
                              <label htmlFor={`score1-${m.id}`} className="label-light !mb-1 text-xs">
                                {m.player1Label} score
                              </label>
                              <input id={`score1-${m.id}`} name="score1" inputMode="numeric" className="field-light !min-h-10 w-20" />
                            </div>
                            <div>
                              <label htmlFor={`score2-${m.id}`} className="label-light !mb-1 text-xs">
                                {m.player2Label} score
                              </label>
                              <input id={`score2-${m.id}`} name="score2" inputMode="numeric" className="field-light !min-h-10 w-20" />
                            </div>
                            <PendingButton className="btn btn-stop btn-sm" pendingLabel="Finishing (lights off)…">
                              Finish · lights off
                            </PendingButton>
                          </form>
                        )}
                        {(m.status === "pending" && (!m.player1Id || !m.player2Id)) && (
                          <p className="text-sm text-ink-soft">Waiting for the previous round…</p>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      <section className="card-light p-5" aria-labelledby="entries-heading">
        <h2 id="entries-heading" className="font-display text-xl font-semibold tracking-tight">
          Entries ({registered.length})
        </h2>
        {registered.length === 0 ? (
          <p className="mt-2 text-sm text-ink-soft">No entries yet. Members enter from the members app.</p>
        ) : (
          <ol className="mt-2 divide-y divide-paper-line">
            {registered.map((e) => (
              <li key={e.id} className="flex items-center justify-between py-2 text-sm">
                <span>
                  {e.seed ? <span className="text-ink-soft">#{e.seed} </span> : null}
                  <span className="font-semibold">{e.memberName}</span>
                </span>
                <span className="text-xs text-ink-soft">
                  {e.entryFeePaise > 0 ? `${formatPaise(e.entryFeePaise)} paid · ` : ""}
                  {formatDateTime(e.createdAt)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
