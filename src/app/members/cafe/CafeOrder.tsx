"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { formatPaise } from "@/lib/money";
import { CSRF_HEADER } from "@/lib/security/constants";
import type { CafeItem } from "@/lib/services/cafe";

const STATUS_LABEL: Record<string, string> = {
  placed: "With the kitchen",
  preparing: "Being prepared",
  served: "Served",
  cancelled: "Cancelled (refunded)",
};

/** Cafe cart: pick quantities, place the order — it is charged to prepaid credit. */
export function CafeOrder({
  items,
  creditPaise,
  csrf,
  runningTableName,
}: {
  items: CafeItem[];
  creditPaise: number;
  csrf: string;
  runningTableName: string | null;
}) {
  const router = useRouter();
  const [cart, setCart] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const lines = useMemo(
    () =>
      items
        .filter((item) => (cart[item.id] ?? 0) > 0)
        .map((item) => ({ item, qty: cart[item.id]!, lineTotal: item.pricePaise * cart[item.id]! })),
    [cart, items],
  );
  const total = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  const affordable = total <= creditPaise;

  function setQty(id: number, qty: number) {
    setCart((prev) => ({ ...prev, [id]: Math.max(0, Math.min(50, qty)) }));
  }

  async function place() {
    if (busy || lines.length === 0) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const requestId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `r${Date.now()}`;
      const response = await fetch("/api/cafe/orders", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", [CSRF_HEADER]: csrf },
        body: JSON.stringify({
          items: lines.map((l) => ({ itemId: l.item.id, qty: l.qty })),
          idempotencyKey: requestId,
        }),
      });
      const data = (await response.json().catch(() => null)) as { message?: string; order?: { id: number } } | null;
      if (!response.ok) {
        setError(data?.message ?? "Could not place the order.");
      } else {
        setDone(`Order #${data?.order?.id ?? ""} placed — it will appear below and the kitchen has it.`);
        setCart({});
        router.refresh();
      }
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const grouped = useMemo(() => {
    const map = new Map<string, CafeItem[]>();
    for (const item of items) {
      const list = map.get(item.category) ?? [];
      list.push(item);
      map.set(item.category, list);
    }
    return [...map.entries()];
  }, [items]);

  return (
    <div className="space-y-5">
      {grouped.length === 0 && (
        <p className="card-dark p-6 text-center text-sm text-chalk-dim">The cafe menu is empty right now. Please check back soon.</p>
      )}
      {grouped.map(([category, catItems]) => (
        <section key={category} aria-label={category}>
          <h2 className="mb-2 font-display text-lg font-semibold">{category}</h2>
          <ul className="space-y-2">
            {catItems.map((item) => {
              const qty = cart[item.id] ?? 0;
              return (
                <li key={item.id} className="card-dark flex items-center gap-3 p-3.5">
                  <span className="text-2xl" aria-hidden>
                    {item.icon || "🍽️"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{item.name}</p>
                    {item.description && <p className="truncate text-xs text-chalk-dim">{item.description}</p>}
                    <p className="mt-0.5 text-sm font-semibold text-brass-300">{formatPaise(item.pricePaise)}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button type="button" className="btn btn-outline-dark btn-sm !min-h-9 !px-2.5" disabled={qty === 0} onClick={() => setQty(item.id, qty - 1)} aria-label={`Remove one ${item.name}`}>
                      <Icon name="minus" className="h-4 w-4" />
                    </button>
                    <span className="w-6 text-center font-display text-base font-semibold">{qty}</span>
                    <button type="button" className="btn btn-outline-dark btn-sm !min-h-9 !px-2.5" onClick={() => setQty(item.id, qty + 1)} aria-label={`Add one ${item.name}`}>
                      <Icon name="plus" className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <div className="card-dark rise-2 p-4">
        <div className="flex items-baseline justify-between">
          <p className="font-semibold">Your order</p>
          <p className="font-display text-xl font-semibold text-brass-300">{formatPaise(total)}</p>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-chalk-dim">
          Paid from your credit (balance {formatPaise(creditPaise)})
          {runningTableName ? ` and served at ${runningTableName}` : ""}. Cancelling an order refunds it in full.
        </p>
        {lines.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm text-chalk-dim">
            {lines.map((l) => (
              <li key={l.item.id} className="flex justify-between">
                <span>
                  {l.qty} × {l.item.name}
                </span>
                <span>{formatPaise(l.lineTotal)}</span>
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className="mt-3 rounded-lg border border-cue-400/40 bg-cue-600/20 px-3 py-2 text-sm font-semibold text-cue-300">
            {error}
          </p>
        )}
        {done && (
          <p role="status" className="mt-3 rounded-lg border border-felt-300/35 bg-felt-500/20 px-3 py-2 text-sm font-semibold text-felt-100">
            {done}
          </p>
        )}
        <button type="button" className="btn btn-brass mt-3 w-full" disabled={busy || lines.length === 0 || !affordable} onClick={() => void place()}>
          {busy ? "Placing order…" : lines.length === 0 ? "Pick an item to order" : affordable ? `Place order · ${formatPaise(total)}` : "Not enough credit for this order"}
        </button>
      </div>

      <p className="sr-only">{Object.keys(STATUS_LABEL).join(", ")}</p>
    </div>
  );
}
