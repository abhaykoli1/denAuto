import type { Metadata } from "next";
import Link from "next/link";
import { formatDateTime, formatWeekday } from "@/lib/format";
import { formatPaise, formatPaiseShort } from "@/lib/money";
import { csrfToken, requireOwner } from "@/lib/security/auth";
import { getDailyRevenue, getLiveSnapshot, listLogs } from "@/lib/services/reports";
import { LiveBoard } from "../_components/LiveBoard";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Live tables" };

export default async function OwnerLivePage() {
  const auth = await requireOwner();
  const [snapshot, daily, recent, token] = await Promise.all([
    getLiveSnapshot(),
    getDailyRevenue(7),
    listLogs({ pageSize: 6 }),
    csrfToken(auth.csrfBinding),
  ]);

  const peak = Math.max(1, ...daily.map((day) => day.revenuePaise));
  const weekTotal = daily.reduce((sum, day) => sum + day.revenuePaise, 0);
  const weekGames = daily.reduce((sum, day) => sum + day.games, 0);

  return (
    <div className="space-y-8">
      <LiveBoard initial={snapshot} csrf={token} />

      <div className="grid gap-6 lg:grid-cols-5">
        <section className="card-light flex flex-col p-5 lg:col-span-3" aria-labelledby="revenue-heading">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="revenue-heading" className="font-display text-xl font-semibold tracking-tight">
                Revenue, last 7 days
              </h2>
              <p className="text-sm text-ink-soft">
                {weekGames} {weekGames === 1 ? "game" : "games"} billed
              </p>
            </div>
            <p className="font-display text-2xl font-semibold tracking-tight">{formatPaise(weekTotal)}</p>
          </div>

          <ol className="mt-5 grid min-h-44 flex-1 grid-cols-7 gap-2" aria-label="Billed per day">
            {daily.map((day, index) => {
              const isToday = index === daily.length - 1;
              const percent = day.revenuePaise > 0 ? Math.max(4, Math.round((day.revenuePaise / peak) * 100)) : 0;
              const wholeRupees = day.revenuePaise - (day.revenuePaise % 100);
              return (
                <li key={day.day} className="flex min-w-0 flex-col items-center gap-1.5">
                  <span className="h-4 max-w-full truncate text-[0.68rem] font-semibold text-ink-soft">
                    {day.revenuePaise > 0 ? formatPaiseShort(wholeRupees) : ""}
                  </span>
                  <div className="flex w-full flex-1 items-end justify-center border-b border-paper-line">
                    <div
                      className={`w-full max-w-10 rounded-t-md ${isToday ? "bg-felt-500" : "bg-felt-500/35"}`}
                      style={{ height: `${percent}%` }}
                    />
                  </div>
                  <span className={`text-xs ${isToday ? "font-semibold text-ink" : "text-ink-soft"}`}>
                    {isToday ? "Today" : formatWeekday(day.startMs)}
                    <span className="sr-only">
                      : {formatPaise(day.revenuePaise)} from {day.games} games
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        </section>

        <section className="card-light p-5 lg:col-span-2" aria-labelledby="recent-heading">
          <div className="flex items-end justify-between gap-3">
            <h2 id="recent-heading" className="font-display text-xl font-semibold tracking-tight">
              Recent activity
            </h2>
            <Link href="/owner/logs" className="text-sm font-semibold text-felt-600 underline-offset-4 hover:underline">
              See all
            </Link>
          </div>
          {recent.rows.length === 0 ? (
            <p className="mt-4 text-sm text-ink-soft">
              Nothing yet. Registrations, games, top-ups and sign-ins will appear here.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-paper-line">
              {recent.rows.map((entry) => (
                <li key={entry.id} className="py-2.5">
                  <p className="text-sm leading-snug">{entry.message}</p>
                  <p className="mt-0.5 text-xs text-ink-soft">{formatDateTime(entry.createdAt)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
