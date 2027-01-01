import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Notice } from "@/components/Notice";
import { PendingButton } from "@/components/PendingButton";
import { formatDateTime } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import { csrfToken, requireMember } from "@/lib/security/auth";
import { CSRF_FIELD } from "@/lib/security/constants";
import { getTournamentDetail } from "@/lib/services/tournaments";
import { MemberShell, errorMessage, noticeMessage, one, type SearchParams } from "../../_ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tournament" };

export default async function MemberTournamentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const auth = await requireMember();
  const id = Number((await params).id);
  const detail = Number.isInteger(id) && id > 0 ? await getTournamentDetail(id) : null;
  if (!detail) notFound();

  const qs = await searchParams;
  const error = errorMessage(one(qs.e));
  const notice = noticeMessage(one(qs.ok));
  const token = await csrfToken(auth.csrfBinding);
  const { tournament, entries, matches, standings } = detail;
  const myEntry = entries.find((e) => e.memberId === auth.member.id && e.status === "registered");
  const registeredCount = entries.filter((e) => e.status === "registered").length;
  const rounds = [...new Map(matches.map((m) => [m.roundName, matches.filter((x) => x.roundName === m.roundName)])).entries()];

  return (
    <MemberShell name={auth.member.name} csrf={token} active="tournaments">
      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}

      <div>
        <p className="eyebrow text-brand-500">
          {tournament.format === "knockout" ? "Knockout" : "League"} · {tournament.gameType}
        </p>
        <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight">{tournament.name}</h1>
        <p className="mt-1 text-sm text-coffee-500 tabular-nums">
          {tournament.status} · entry {tournament.entryFeePaise > 0 ? formatPaise(tournament.entryFeePaise) : "free"}
          {tournament.prizePaise > 0 ? ` · prize ${formatPaise(tournament.prizePaise)}` : ""} · {registeredCount}/{tournament.maxPlayers}{" "}
          entered
          {tournament.scheduledAt ? ` · starts ${formatDateTime(tournament.scheduledAt)}` : ""}
        </p>
        {tournament.description && <p className="mt-2 text-sm text-coffee-500">{tournament.description}</p>}
        {tournament.championMemberId && (
          <p className="mt-3 rounded-xl border border-brand-500/40 bg-brand-500/10 px-3 py-2 text-sm font-semibold text-brand-600">
            🏆 Champion: {entries.find((e) => e.memberId === tournament.championMemberId)?.memberName ?? "—"}
            {tournament.prizePaid ? " · prize paid" : ""}
          </p>
        )}
      </div>

      {tournament.status === "open" && !myEntry && (
        <form method="post" action={`/api/tournaments/${tournament.id}/register`} className="card-dark p-4">
          <input type="hidden" name={CSRF_FIELD} value={token} />
          <p className="text-sm">
            {tournament.entryFeePaise > 0
              ? `Entry is ${formatPaise(tournament.entryFeePaise)} from your credit (balance ${formatPaise(auth.member.creditPaise)}). Withdrawing before play refunds it.`
              : "Free entry. Withdraw any time before play starts."}
          </p>
          <PendingButton className="btn btn-brass mt-3 w-full" pendingLabel="Entering…">
            Enter tournament
          </PendingButton>
        </form>
      )}

      {myEntry && tournament.status === "open" && (
        <form method="post" action={`/api/tournaments/${tournament.id}/withdraw`} className="card-dark flex items-center justify-between gap-3 p-4">
          <input type="hidden" name={CSRF_FIELD} value={token} />
          <p className="text-sm font-semibold">
            You&apos;re in{myEntry.seed ? ` · seed #${myEntry.seed}` : ""} ✓
          </p>
          <PendingButton className="btn btn-outline-dark btn-sm" pendingLabel="Withdrawing…">
            Withdraw
          </PendingButton>
        </form>
      )}

      {standings.length > 0 && (
        <section aria-labelledby="standings-heading">
          <h2 id="standings-heading" className="mb-2 font-display text-lg font-semibold">
            League table
          </h2>
          <div className="card-dark overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-coffee-900/10 text-xs text-coffee-500">
                  <th className="px-4 py-2.5 font-semibold">#</th>
                  <th className="px-2 py-2.5 font-semibold">Player</th>
                  <th className="px-2 py-2.5 font-semibold">P</th>
                  <th className="px-2 py-2.5 font-semibold">W</th>
                  <th className="px-2 py-2.5 font-semibold">L</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Pts</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {standings.map((row, i) => (
                  <tr key={row.memberId} className="border-b border-coffee-900/5 last:border-0">
                    <td className="px-4 py-2.5">{i + 1}</td>
                    <td className="px-2 py-2.5 font-semibold">{row.memberName}</td>
                    <td className="px-2 py-2.5">{row.played}</td>
                    <td className="px-2 py-2.5">{row.won}</td>
                    <td className="px-2 py-2.5">{row.lost}</td>
                    <td className="px-4 py-2.5 text-right font-display font-semibold text-brand-500">{row.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {rounds.length > 0 && (
        <section aria-labelledby="bracket-heading" className="space-y-4">
          <h2 id="bracket-heading" className="font-display text-lg font-semibold">
            {tournament.format === "knockout" ? "Bracket" : "Fixtures & results"}
          </h2>
          {rounds.map(([roundName, roundMatches]) => (
            <div key={roundName}>
              <h3 className="eyebrow mb-2 text-coffee-500">{roundName}</h3>
              <ul className="space-y-2">
                {roundMatches.map((m) => (
                  <li key={m.id} className="card-dark px-4 py-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold">
                        {m.player1Label} <span className="text-coffee-500">vs</span> {m.player2Label}
                      </p>
                      <span
                        className={`eyebrow flex-none rounded-full border px-2 py-0.5 ${
                          m.status === "running"
                            ? "border-emerald-600/30 bg-emerald-500/10 text-emerald-700"
                            : m.status === "completed"
                              ? "border-coffee-900/15 text-coffee-500"
                              : "border-coffee-900/10 text-coffee-500"
                        }`}
                      >
                        {m.status === "completed" ? "Done" : m.status === "running" ? "Live" : "Pending"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-coffee-500">
                      {m.status === "completed" && m.winnerId
                        ? `Winner: ${m.winnerId === m.player1Id ? m.player1Label : m.player2Label}${m.score1 !== null && m.score2 !== null ? ` · ${m.score1}–${m.score2}` : ""}`
                        : m.status === "running"
                          ? "On a table now — light on"
                          : "Not played yet"}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      <section aria-labelledby="entries-heading">
        <h2 id="entries-heading" className="mb-2 font-display text-lg font-semibold">
          Entered players
        </h2>
        {entries.filter((e) => e.status === "registered").length === 0 ? (
          <p className="card-dark p-5 text-sm text-coffee-500">Nobody has entered yet — be the first.</p>
        ) : (
          <ol className="card-dark divide-y divide-coffee-900/10 overflow-hidden">
            {entries
              .filter((e) => e.status === "registered")
              .map((e) => (
                <li key={e.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                  <span>
                    {e.seed ? <span className="text-coffee-500">#{e.seed} </span> : null}
                    <span className="font-semibold">{e.memberName}</span>
                    {e.memberId === auth.member.id && <span className="text-brand-500"> (you)</span>}
                  </span>
                  <span className="text-xs text-coffee-500">{formatDateTime(e.createdAt)}</span>
                </li>
              ))}
          </ol>
        )}
      </section>

      <Link href="/members/tournaments" className="btn btn-outline-dark">
        All tournaments
      </Link>
    </MemberShell>
  );
}
