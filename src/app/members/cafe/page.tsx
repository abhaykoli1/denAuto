import type { Metadata } from "next";
import { Notice } from "@/components/Notice";
import { formatDateTime } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import { csrfToken, requireMember } from "@/lib/security/auth";
import { listCafeItems, listMyCafeOrders } from "@/lib/services/cafe";
import { getRunningGameForMember } from "@/lib/services/games";
import { MemberShell, errorMessage, noticeMessage, one, type SearchParams } from "../_ui";
import { CafeOrder } from "./CafeOrder";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cafe" };

const STATUS_LABEL: Record<string, string> = {
  placed: "With the kitchen",
  preparing: "Being prepared",
  served: "Served",
  cancelled: "Cancelled (refunded)",
};

export default async function MemberCafePage({ searchParams }: { searchParams: SearchParams }) {
  const auth = await requireMember();
  const params = await searchParams;
  const [items, orders, game, token] = await Promise.all([
    listCafeItems(true),
    listMyCafeOrders(),
    getRunningGameForMember(auth.member.id),
    csrfToken(auth.csrfBinding),
  ]);
  const error = errorMessage(one(params.e));
  const notice = noticeMessage(one(params.ok));

  return (
    <MemberShell name={auth.member.name} csrf={token} active="cafe">
      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}

      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight">Cafe</h1>
        <p className="mt-1 text-sm text-coffee-500">
          Order to your table — it comes out of your credit (<span className="num font-semibold text-coffee-900">{formatPaise(auth.member.creditPaise)}</span> available)
          {game ? `, game running on ${game.tableName}` : ""}.
        </p>
      </div>

      <CafeOrder items={items} creditPaise={auth.member.creditPaise} csrf={token} runningTableName={game?.tableName ?? null} />

      <section aria-labelledby="my-orders-heading">
        <h2 id="my-orders-heading" className="mb-2 font-display text-lg font-semibold">
          Your orders
        </h2>
        {orders.length === 0 ? (
          <p className="card-dark p-5 text-sm text-coffee-500">No orders yet. Your first cold coffee will show up here.</p>
        ) : (
          <ul className="card-dark divide-y divide-coffee-900/10 overflow-hidden">
            {orders.map((order) => (
              <li key={order.id} className="px-4 py-3.5">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="font-semibold">
                    #{order.id} · {order.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}
                  </p>
                  <p className="flex-none font-display font-semibold tabular-nums text-brand-500">{formatPaise(order.totalPaise)}</p>
                </div>
                <p className="mt-0.5 text-xs text-coffee-500">
                  {formatDateTime(order.createdAt)} · {STATUS_LABEL[order.status] ?? order.status}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </MemberShell>
  );
}
