import type { Metadata } from "next";
import Link from "next/link";
import { Notice } from "@/components/Notice";
import { PendingButton } from "@/components/PendingButton";
import { formatDateTime } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import { csrfToken, requireOwner } from "@/lib/security/auth";
import { CSRF_FIELD } from "@/lib/security/constants";
import { listGameTypes } from "@/lib/services/games";
import { listTournaments } from "@/lib/services/tournaments";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tournaments" };

const ERRORS: Record<string, string> = {
  csrf: "Security check failed, so nothing was changed. Please try again.",
  invalid: "Check the name, format and player limit, then try again.",
  invalid_entry_fee: "Enter the entry fee in rupees (0 for free entry).",
  invalid_prize: "Enter the prize in rupees (0 for no prize).",
  server: "Something went wrong. Please try again.",
};

export default async function OwnerTournamentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireOwner();
  const params = await searchParams;
  const code = Array.isArray(params.e) ? params.e[0] : params.e;
  const error = code ? (ERRORS[code] ?? ERRORS.server) : null;
  const [tournaments, games, token] = await Promise.all([listTournaments(), listGameTypes(), csrfToken(auth.csrfBinding)]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight">Tournaments</h1>
        <p className="mt-1 text-sm text-ink-soft">
          Knockout brackets or a round-robin league. Entry fees come from member credit; matches switch table lights on
          and off.
        </p>
      </div>

      {error && (
        <Notice tone="error" theme="light">
          {error}
        </Notice>
      )}

      {tournaments.length === 0 ? (
        <div className="card-light p-8 text-center">
          <p className="font-semibold">No tournaments yet.</p>
          <p className="mt-1 text-sm text-ink-soft">Create your first one below — members can enter straight from the app.</p>
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {tournaments.map((t) => (
            <li key={t.id}>
              <Link href={`/owner/tournaments/${t.id}`} className="card-light block p-4 transition hover:border-felt-500/40">
                <div className="flex items-start justify-between gap-3">
                  <p className="font-display text-lg font-semibold">{t.name}</p>
                  <span className="eyebrow flex-none rounded-full border border-paper-line px-2.5 py-1 text-ink-soft">{t.status}</span>
                </div>
                <p className="mt-1 text-sm text-ink-soft">
                  {t.format === "knockout" ? "Knockout" : "League"} · {t.gameType} · {t.entryCount}/{t.maxPlayers} entered · entry{" "}
                  {t.entryFeePaise > 0 ? formatPaise(t.entryFeePaise) : "free"}
                  {t.prizePaise > 0 ? ` · prize ${formatPaise(t.prizePaise)}` : ""}
                  {t.scheduledAt ? ` · ${formatDateTime(t.scheduledAt)}` : ""}
                </p>
                <p className="mt-2 text-sm font-semibold text-felt-600">Manage →</p>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <section className="card-light p-5" aria-labelledby="create-tournament-heading">
        <h2 id="create-tournament-heading" className="font-display text-xl font-semibold tracking-tight">
          Create a tournament
        </h2>
        <form method="post" action="/api/owner/tournaments" className="mt-4 space-y-4">
          <input type="hidden" name={CSRF_FIELD} value={token} />
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="t-name" className="label-light">Name</label>
              <input id="t-name" name="name" required maxLength={80} className="field-light" placeholder="Sunday Snooker Open" />
            </div>
            <div>
              <label htmlFor="t-format" className="label-light">Format</label>
              <select id="t-format" name="format" className="field-light">
                <option value="knockout">Knockout (single elimination)</option>
                <option value="league">League (round-robin, 3 pts per win)</option>
              </select>
            </div>
            <div>
              <label htmlFor="t-game" className="label-light">Game</label>
              <select id="t-game" name="gameType" className="field-light" defaultValue="">
                <option value="">Snooker (default)</option>
                {games
                  .filter((g) => g.isActive)
                  .map((g) => (
                    <option key={g.id} value={g.name}>
                      {g.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label htmlFor="t-fee" className="label-light">Entry fee (₹, 0 = free)</label>
              <input id="t-fee" name="entryFeeRupees" inputMode="decimal" defaultValue="0" className="field-light" />
            </div>
            <div>
              <label htmlFor="t-prize" className="label-light">Prize (₹, optional)</label>
              <input id="t-prize" name="prizeRupees" inputMode="decimal" defaultValue="0" className="field-light" />
            </div>
            <div>
              <label htmlFor="t-max" className="label-light">Max players</label>
              <input id="t-max" name="maxPlayers" type="number" min={2} max={128} defaultValue={16} className="field-light" />
            </div>
            <div>
              <label htmlFor="t-when" className="label-light">Scheduled start (optional)</label>
              <input id="t-when" name="scheduledAt" type="datetime-local" className="field-light" />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="t-desc" className="label-light">Description (optional)</label>
              <input id="t-desc" name="description" maxLength={500} className="field-light" />
            </div>
          </div>
          <PendingButton className="btn btn-felt" pendingLabel="Creating…">
            Create &amp; open registration
          </PendingButton>
        </form>
      </section>
    </div>
  );
}
