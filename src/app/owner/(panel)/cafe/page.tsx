import type { Metadata } from "next";
import { AutoRefresh } from "@/components/AutoRefresh";
import { csrfToken, requireOwner } from "@/lib/security/auth";
import { listCafeItems, listOwnerCafeOrders } from "@/lib/services/cafe";
import { CafeManager } from "../../_components/CafeManager";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cafe" };

export default async function OwnerCafePage() {
  const auth = await requireOwner();
  const [items, orders, token] = await Promise.all([
    listCafeItems(false),
    listOwnerCafeOrders(),
    csrfToken(auth.csrfBinding),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight">Cafe</h1>
        <p className="mt-1 text-sm text-ink-soft">Menu prices members pay from credit, and the live order queue.</p>
      </div>
      <CafeManager items={items} orders={orders} csrf={token} />
      <AutoRefresh seconds={10} />
    </div>
  );
}
