import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { formatDateTime, formatMinutes } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import { csrfToken, requireMember } from "@/lib/security/auth";
import { listBills, listTopUps, parsePage } from "@/lib/services/reports";
import { MemberShell, one, type SearchParams } from "../_ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Bills & top-ups" };

const PAGE_SIZE = 15;

export default async function MemberHistoryPage({ searchParams }: { searchParams: SearchParams }) {
  const auth = await requireMember();
  const params = await searchParams;
  const tab = one(params.tab) === "topups" ? "topups" : "bills";
  const page = parsePage(params.page);
  const token = await csrfToken(auth.csrfBinding);

  const bills = tab === "bills" ? await listBills({ memberId: auth.member.id, page, pageSize: PAGE_SIZE }) : null;
  const topUps = tab === "topups" ? await listTopUps({ memberId: auth.member.id, page, pageSize: PAGE_SIZE }) : null;
  const hasNext = bills?.hasNext ?? topUps?.hasNext ?? false;
  const pageHref = (target: number) => `/members/history?tab=${tab}&page=${target}`;

  return (
    <MemberShell name={auth.member.name} csrf={token} active="history">
      <div className="flex items-end justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold tracking-tight">Bills &amp; top-ups</h1>
        <p className="text-sm text-coffee-500">
          Credit <span className="num font-semibold text-brand-500">{formatPaise(auth.member.creditPaise)}</span>
        </p>
      </div>

      <div className="grid grid-cols-2 gap-1 rounded-2xl border border-coffee-900/10 bg-cream-100 p-1" role="tablist" aria-label="History">
        {(
          [
            ["bills", "Past bills"],
            ["topups", "Credit top-ups"],
          ] as const
        ).map(([key, label]) => (
          <Link
            key={key}
            href={`/members/history?tab=${key}`}
            role="tab"
            aria-selected={tab === key}
            className={`flex min-h-11 items-center justify-center rounded-xl text-sm font-semibold transition ${
              tab === key ? "bg-brand-500 text-white" : "text-coffee-500 hover:text-coffee-900"
            }`}
          >
            {label}
          </Link>
        ))}
      </div>

      {bills &&
        (bills.rows.length === 0 ? (
          <div className="card-dark p-6 text-center">
            <span className="mx-auto grid size-12 place-items-center rounded-full border border-coffee-900/10 bg-cream-100 text-brand-500" aria-hidden>
              <Icon name="receipt" className="h-6 w-6" />
            </span>
            <p className="mt-3 font-display text-lg font-semibold">{page > 1 ? "No more bills" : "No bills yet"}</p>
            <p className="mx-auto mt-1 max-w-[16rem] text-sm text-coffee-500">
              {page > 1 ? "You are at the end of your history." : "Your first game will show up here as soon as it stops."}
            </p>
          </div>
        ) : (
          <ul className="card-dark divide-y divide-coffee-900/10 overflow-hidden">
            {bills.rows.map((bill) => (
              <li key={bill.id}>
                <Link
                  href={`/members/bills/${bill.id}`}
                  className="flex items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-cream-100"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">
                      {bill.tableName} · {formatMinutes(bill.billedMinutes)}
                    </span>
                    <span className="block truncate text-xs text-coffee-500">
                      {formatDateTime(bill.startedAt)}{bill.gameName ? ` · ${bill.gameName}` : ""}
                      {bill.stopReason === "credit_exhausted" ? " · stopped automatically" : ""}
                      {bill.stopReason === "owner" ? " · stopped by owner" : ""}
                    </span>
                  </span>
                  <span className="flex flex-none items-center gap-1 font-display text-lg font-semibold tabular-nums">
                    {formatPaise(-bill.amountPaise, { signed: true })}
                    <Icon name="chevron-right" className="h-4 w-4 text-coffee-500" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ))}

      {topUps &&
        (topUps.rows.length === 0 ? (
          <div className="card-dark p-6 text-center">
            <span className="mx-auto grid size-12 place-items-center rounded-full border border-coffee-900/10 bg-cream-100 text-brand-500" aria-hidden>
              <Icon name="wallet" className="h-6 w-6" />
            </span>
            <p className="mt-3 font-display text-lg font-semibold">{page > 1 ? "No more top-ups" : "No top-ups yet"}</p>
            <p className="mx-auto mt-1 max-w-[16rem] text-sm text-coffee-500">
              {page > 1 ? "You are at the end of your history." : "Pay the owner and your credit is added here."}
            </p>
          </div>
        ) : (
          <ul className="card-dark divide-y divide-coffee-900/10 overflow-hidden">
            {topUps.rows.map((topUp) => (
              <li key={topUp.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">Credit added{topUp.note ? ` · ${topUp.note}` : ""}</span>
                  <span className="block truncate text-xs text-coffee-500">
                    {formatDateTime(topUp.createdAt)} · balance {formatPaise(topUp.balanceAfterPaise)}
                  </span>
                </span>
                <span className="flex-none font-display text-lg font-semibold tabular-nums text-emerald-600">
                  {formatPaise(topUp.amountPaise, { signed: true })}
                </span>
              </li>
            ))}
          </ul>
        ))}

      {(page > 1 || hasNext) && (
        <nav className="flex items-center justify-between gap-3" aria-label="Pages">
          {page > 1 ? (
            <Link href={pageHref(page - 1)} className="btn btn-outline-dark btn-sm">
              <Icon name="chevron-left" className="h-4 w-4" />
              Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-sm text-coffee-500">Page {page}</span>
          {hasNext ? (
            <Link href={pageHref(page + 1)} className="btn btn-outline-dark btn-sm">
              Older
              <Icon name="chevron-right" className="h-4 w-4" />
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </MemberShell>
  );
}
