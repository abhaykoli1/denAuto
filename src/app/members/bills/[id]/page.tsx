import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Notice } from "@/components/Notice";
import { CLUB_NAME } from "@/lib/config";
import { formatDate, formatMinutes, formatTime } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import { csrfToken, requireMember } from "@/lib/security/auth";
import { getBill } from "@/lib/services/reports";
import { parseId } from "@/lib/validation";
import { MemberShell, one, type SearchParams } from "../../_ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Bill" };

const REASONS = {
  member: "You stopped this game.",
  owner: "This game was stopped by the owner.",
  credit_exhausted: "This game stopped automatically because your credit ran out.",
} as const;

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="text-ink-soft">{label}</dt>
      <dd className="text-right font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

export default async function MemberBillPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const auth = await requireMember();
  const billId = parseId((await params).id);
  // Scoped to the logged-in member: other members' bills are simply "not found".
  const bill = billId ? await getBill(billId, auth.member.id) : null;
  if (!bill) notFound();

  const justStopped = one((await searchParams).stopped) === "1";
  const token = await csrfToken(auth.csrfBinding);

  return (
    <MemberShell name={auth.member.name} csrf={token} active="history">
      {justStopped && (
        <Notice tone="success">
          Game stopped. {formatPaise(bill.amountPaise)} was taken from your credit.
        </Notice>
      )}

      <article className="rise rounded-2xl bg-paper px-5 pb-5 pt-6 text-ink shadow-[0_24px_50px_-24px_rgba(0,0,0,0.9)]">
        <header className="border-b border-dashed border-ink/25 pb-4 text-center">
          <p className="eyebrow text-ink-soft">{CLUB_NAME}</p>
          <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight">Bill #{bill.id}</h1>
          <p className="mt-0.5 text-sm text-ink-soft">{formatDate(bill.endedAt)}</p>
        </header>

        <dl className="divide-y divide-dashed divide-ink/15 text-sm">
          <Row label="Table" value={bill.tableName} />
          {bill.gameName && <Row label="Game" value={bill.gameName} />}
          <Row label="Started" value={formatTime(bill.startedAt)} />
          <Row label="Ended" value={formatTime(bill.endedAt)} />
          <Row label="Time billed" value={formatMinutes(bill.billedMinutes)} />
          <Row label="Players" value={String(bill.playerCount)} />
          <Row label="Rate" value={`${formatPaise(bill.ratePerMinPaise)} base/min${bill.effectiveRatePerMinPaise !== bill.ratePerMinPaise ? ` · ended at ${formatPaise(bill.effectiveRatePerMinPaise)}/min` : ""}`} />
          {bill.breakdown && bill.breakdown.length > 0 && bill.breakdown.map((row, i) => (
            <Row key={i} label={`Breakdown ${i + 1}`} value={`${formatMinutes(row.minutes)} × ${formatPaise(row.ratePerMinPaise)} = ${formatPaise(row.amountPaise)}`} />
          ))}
        </dl>

        <div className="mt-2 flex items-baseline justify-between gap-4 border-t-2 border-ink pt-3">
          <span className="font-semibold">Total charged</span>
          <span className="font-display text-3xl font-semibold tabular-nums tracking-tight">{formatPaise(bill.amountPaise)}</span>
        </div>
        {bill.balanceAfterPaise !== null && (
          <p className="mt-1 flex items-baseline justify-between gap-4 text-sm text-ink-soft">
            <span>Credit left after this bill</span>
            <span className="font-semibold tabular-nums">{formatPaise(bill.balanceAfterPaise)}</span>
          </p>
        )}

        <p className="mt-4 rounded-lg bg-paper-sunk px-3 py-2.5 text-xs leading-relaxed text-ink-soft">
          {REASONS[bill.stopReason]} Billed per started minute.
        </p>
      </article>

      <div className="grid grid-cols-2 gap-3">
        <Link href="/members/history" className="btn btn-outline-dark">
          All bills
        </Link>
        <Link href="/members" className="btn btn-brass">
          Back to tables
        </Link>
      </div>
    </MemberShell>
  );
}
