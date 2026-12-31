import type { Metadata } from "next";
import { formatDateTime } from "@/lib/format";
import { requireOwner } from "@/lib/security/auth";
import { listLogs, parsePage } from "@/lib/services/reports";
import { Pager } from "../../_components/Pager";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Activity" };

const ACTOR_STYLES = {
  member: "bg-felt-500/12 text-felt-700",
  owner: "bg-brass-300/35 text-brass-700",
  system: "bg-ink/8 text-ink-soft",
} as const;

function isAlert(action: string): boolean {
  return action.startsWith("security.") || action.endsWith("login_failed");
}

export default async function OwnerLogsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOwner();
  const page = parsePage((await searchParams).page);
  const list = await listLogs({ page, pageSize: 40 });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight">Activity</h1>
        <p className="mt-1 text-sm text-ink-soft">
          Everything that happens in the club: sign-ups, sign-ins, games, automatic stops, top-ups and setting changes.
        </p>
      </div>

      {list.rows.length === 0 ? (
        <p className="card-light p-8 text-center text-sm text-ink-soft">
          {page > 1 ? "No more activity." : "Nothing has happened yet."}
        </p>
      ) : (
        <ul className="card-light divide-y divide-paper-line">
          {list.rows.map((entry) => (
            <li key={entry.id} className="flex items-start gap-3 px-4 py-3">
              <span className={`eyebrow mt-0.5 w-[4.25rem] flex-none rounded-md px-1.5 py-1 text-center ${ACTOR_STYLES[entry.actor]}`}>
                {entry.actor}
              </span>
              <div className="min-w-0 flex-1">
                <p className={`text-sm leading-snug ${isAlert(entry.action) ? "font-semibold text-cue-700" : ""}`}>
                  {entry.message}
                </p>
                <p className="mt-0.5 text-xs text-ink-soft">
                  {formatDateTime(entry.createdAt)}
                  {entry.ip ? ` · ${entry.ip}` : ""}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Pager page={list.page} hasNext={list.hasNext} hrefFor={(target) => `/owner/logs?page=${target}`} />
    </div>
  );
}
