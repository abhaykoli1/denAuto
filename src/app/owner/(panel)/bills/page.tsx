import type { Metadata } from "next";
import Link from "next/link";
import { formatDateTime, formatMinutes, formatPhone, formatTime } from "@/lib/format";
import { formatPaise, formatPaiseShort } from "@/lib/money";
import { requireOwner } from "@/lib/security/auth";
import { listBills, listTopUps, parsePage } from "@/lib/services/reports";
import { Pager } from "../../_components/Pager";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Bills" };

const PAGE_SIZE = 25;

const STOP_LABELS = {
  member: "Stopped by member",
  owner: "Stopped by owner",
  credit_exhausted: "Auto-stopped: credit ran out",
} as const;

export default async function OwnerBillsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOwner();
  const params = await searchParams;
  const tab = (Array.isArray(params.tab) ? params.tab[0] : params.tab) === "topups" ? "topups" : "bills";
  const page = parsePage(params.page);

  const bills = tab === "bills" ? await listBills({ page, pageSize: PAGE_SIZE }) : null;
  const topUps = tab === "topups" ? await listTopUps({ page, pageSize: PAGE_SIZE }) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Bills</h1>
          <p className="mt-1 text-sm text-ink-soft">Every finished game and every credit top-up, newest first.</p>
        </div>
        <div className="grid w-full grid-cols-2 gap-1 rounded-2xl border border-paper-line bg-paper-sunk p-1 sm:w-auto" role="tablist" aria-label="Ledger">
          {(
            [
              ["bills", "Game bills"],
              ["topups", "Credit top-ups"],
            ] as const
          ).map(([key, label]) => (
            <Link
              key={key}
              href={`/owner/bills?tab=${key}`}
              role="tab"
              aria-selected={tab === key}
              className={`flex min-h-10 items-center justify-center rounded-xl px-4 text-sm font-semibold transition ${
                tab === key ? "bg-felt-700 text-chalk" : "text-ink-soft hover:text-ink"
              }`}
            >
              {label}
            </Link>
          ))}
        </div>
      </div>

      {bills &&
        (bills.rows.length === 0 ? (
          <p className="card-light p-8 text-center text-sm text-ink-soft">
            {page > 1 ? "No more bills." : "No bills yet. A bill is saved every time a game stops."}
          </p>
        ) : (
          <ul className="card-light divide-y divide-paper-line">
            {bills.rows.map((bill) => (
              <li key={bill.id} className="flex items-start justify-between gap-4 px-4 py-3.5">
                <div className="min-w-0">
                  <p className="font-semibold">
                    <span className="text-ink-soft">#{bill.id}</span> {bill.memberName}
                    <span className="font-normal text-ink-soft"> · {bill.tableName}{bill.gameName ? ` · ${bill.gameName}` : ""}</span>
                  </p>
                  <p className="mt-0.5 text-sm text-ink-soft">
                    {formatDateTime(bill.startedAt)} to {formatTime(bill.endedAt)} · {formatMinutes(bill.billedMinutes)} · {bill.playerCount}{" "}
                    {bill.playerCount === 1 ? "player" : "players"} at {formatPaiseShort(bill.effectiveRatePerMinPaise)}/min
                  </p>
                  <p className={`mt-0.5 text-xs ${bill.stopReason === "credit_exhausted" ? "font-semibold text-brass-700" : "text-ink-soft"}`}>
                    {STOP_LABELS[bill.stopReason]} · {formatPhone(bill.memberPhone)}
                  </p>
                </div>
                <p className="flex-none text-right font-display text-xl font-semibold tracking-tight">
                  {formatPaise(bill.amountPaise)}
                  {bill.balanceAfterPaise !== null && (
                    <span className="block font-sans text-xs font-normal tracking-normal text-ink-soft">
                      left {formatPaise(bill.balanceAfterPaise)}
                    </span>
                  )}
                </p>
              </li>
            ))}
          </ul>
        ))}

      {topUps &&
        (topUps.rows.length === 0 ? (
          <p className="card-light p-8 text-center text-sm text-ink-soft">
            {page > 1 ? "No more top-ups." : "No top-ups yet. Add credit to a member from the Members page."}
          </p>
        ) : (
          <ul className="card-light divide-y divide-paper-line">
            {topUps.rows.map((topUp) => (
              <li key={topUp.id} className="flex items-start justify-between gap-4 px-4 py-3.5">
                <div className="min-w-0">
                  <p className="font-semibold">{topUp.memberName}</p>
                  <p className="mt-0.5 text-sm text-ink-soft">
                    {formatDateTime(topUp.createdAt)} · {formatPhone(topUp.memberPhone)}
                    {topUp.note ? ` · ${topUp.note}` : ""}
                  </p>
                </div>
                <p className="flex-none text-right font-display text-xl font-semibold tracking-tight text-felt-600">
                  {formatPaise(topUp.amountPaise, { signed: true })}
                  <span className="block font-sans text-xs font-normal tracking-normal text-ink-soft">
                    balance {formatPaise(topUp.balanceAfterPaise)}
                  </span>
                </p>
              </li>
            ))}
          </ul>
        ))}

      <Pager
        page={page}
        hasNext={bills?.hasNext ?? topUps?.hasNext ?? false}
        hrefFor={(target) => `/owner/bills?tab=${tab}&page=${target}`}
      />
    </div>
  );
}
