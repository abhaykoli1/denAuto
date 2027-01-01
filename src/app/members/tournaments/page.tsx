import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { formatDateTime } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import { csrfToken, requireMember } from "@/lib/security/auth";
import { listTournaments } from "@/lib/services/tournaments";
import { MemberShell } from "../_ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tournaments" };

const STATUS_LABEL: Record<string, string> = {
  draft: "Coming soon",
  open: "Registration open",
  running: "In play",
  completed: "Finished",
  cancelled: "Cancelled",
};

const STATUS_CHIP: Record<string, string> = {
  open: "border-brass-400/40 text-brass-300",
  running: "border-felt-300/40 text-felt-200",
  completed: "border-white/15 text-chalk-dim",
  draft: "border-white/15 text-chalk-dim",
  cancelled: "border-cue-400/40 text-cue-300",
};

export default async function MemberTournamentsPage() {
  const auth = await requireMember();
  const [tournaments, token] = await Promise.all([listTournaments(), csrfToken(auth.csrfBinding)]);

  return (
    <MemberShell name={auth.member.name} csrf={token} active="tournaments">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight">Tournaments</h1>
        <p className="mt-1 text-sm text-chalk-dim">
          Enter with your credit. Matches are played on club tables — lights on, entry fee covers the match.
        </p>
      </div>

      {tournaments.length === 0 ? (
        <div className="card-dark p-6 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-full border border-white/10 bg-white/5 text-brass-300" aria-hidden>
            <Icon name="trophy" className="h-6 w-6" />
          </span>
          <p className="mt-3 font-display text-lg font-semibold">No tournaments yet</p>
          <p className="mx-auto mt-1 max-w-[16rem] text-sm text-chalk-dim">
            Nothing is open right now. When the owner announces a tournament, it will appear here.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {tournaments.map((t) => (
            <li key={t.id}>
              <Link href={`/members/tournaments/${t.id}`} className="card-dark lift block p-4 hover:border-brass-400/50">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-display text-lg font-semibold">{t.name}</p>
                    <p className="mt-0.5 text-xs text-chalk-dim">
                      {t.format === "knockout" ? "Knockout bracket" : "League (round-robin)"} · {t.gameType}
                      {t.scheduledAt ? ` · ${formatDateTime(t.scheduledAt)}` : ""}
                    </p>
                  </div>
                  <span className={`eyebrow flex-none rounded-full border px-2.5 py-1 ${STATUS_CHIP[t.status] ?? "border-white/15 text-chalk-dim"}`}>
                    {STATUS_LABEL[t.status] ?? t.status}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums">
                  <span>
                    Entry <strong>{t.entryFeePaise > 0 ? formatPaise(t.entryFeePaise) : "Free"}</strong>
                  </span>
                  {t.prizePaise > 0 && (
                    <span>
                      Prize <strong className="text-brass-300">{formatPaise(t.prizePaise)}</strong>
                    </span>
                  )}
                  <span>
                    {t.entryCount}/{t.maxPlayers} entered
                  </span>
                </div>
                <p className="mt-2.5 inline-flex items-center gap-1 text-sm font-semibold text-brass-300">
                  View bracket <Icon name="chevron-right" className="h-4 w-4" />
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </MemberShell>
  );
}
