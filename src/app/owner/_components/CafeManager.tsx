"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Notice } from "@/components/Notice";
import { formatDateTime } from "@/lib/format";
import { formatPaise, paiseToInputValue, parseRupeesToPaise } from "@/lib/money";
import type { CafeItem, CafeOrder } from "@/lib/services/cafe";
import { ownerApi } from "./api";

type Message = { tone: "success" | "error"; text: string } | null;

const STATUS_LABEL: Record<string, string> = {
  placed: "New",
  preparing: "Preparing",
  served: "Served",
  cancelled: "Cancelled",
};

function ItemRow({ item, csrf, onResult }: { item: CafeItem; csrf: string; onResult: (m: Message) => void }) {
  const router = useRouter();
  const [price, setPrice] = useState(paiseToInputValue(item.pricePaise));
  const [busy, setBusy] = useState(false);
  const pricePaise = parseRupeesToPaise(price);
  const priceDirty = pricePaise !== null && pricePaise !== item.pricePaise;

  async function patch(body: Record<string, unknown>, success: string) {
    setBusy(true);
    const result = await ownerApi<{ ok: true }>(`/api/owner/cafe/items/${item.id}`, { method: "PATCH", csrf, body });
    setBusy(false);
    onResult(result.ok ? { tone: "success", text: success } : { tone: "error", text: result.message });
    if (result.ok) router.refresh();
  }

  return (
    <li className="flex flex-wrap items-center gap-2 py-3">
      <span className="text-xl" aria-hidden>
        {item.icon || "🍽️"}
      </span>
      <div className="min-w-0 flex-1 basis-44">
        <p className="truncate font-semibold">{item.name}</p>
        <p className="text-xs text-ink-soft">
          {item.category}
          {item.description ? ` · ${item.description}` : ""}
        </p>
      </div>
      <input
        className="field-light !min-h-10 w-28"
        inputMode="decimal"
        value={price}
        onChange={(e) => setPrice(e.target.value)}
        aria-label={`Price in rupees for ${item.name}`}
      />
      {priceDirty && (
        <button type="button" className="btn btn-felt btn-sm" disabled={busy} onClick={() => void patch({ priceRupees: price }, `${item.name} now ${formatPaise(pricePaise!)}.`)}>
          Save price
        </button>
      )}
      <span className={`eyebrow w-20 text-center ${item.isAvailable ? "text-felt-600" : "text-ink-soft"}`}>
        {item.isAvailable ? "On menu" : "Hidden"}
      </span>
      <button
        type="button"
        className="btn btn-outline-light btn-sm"
        disabled={busy}
        onClick={() => void patch({ isAvailable: !item.isAvailable }, item.isAvailable ? `${item.name} hidden from the menu.` : `${item.name} is back on the menu.`)}
      >
        {item.isAvailable ? "Hide" : "Show"}
      </button>
    </li>
  );
}

export function CafeManager({ items, orders, csrf }: { items: CafeItem[]; orders: CafeOrder[]; csrf: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Cafe");
  const [price, setPrice] = useState("");
  const [icon, setIcon] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  function handleResult(next: Message) {
    setMessage(next);
    if (next?.tone === "success") router.refresh();
  }

  async function addItem(event: FormEvent) {
    event.preventDefault();
    if (busy || !name.trim() || parseRupeesToPaise(price) === null) return;
    setBusy(true);
    const result = await ownerApi<{ ok: true }>("/api/owner/cafe/items", {
      method: "POST",
      csrf,
      body: { name: name.trim(), category, priceRupees: price, description: description.trim() || undefined, icon: icon.trim() || undefined },
    });
    setBusy(false);
    if (result.ok) {
      setName("");
      setPrice("");
      setIcon("");
      setDescription("");
    }
    handleResult(result.ok ? { tone: "success", text: `${name.trim()} added to the menu.` } : { tone: "error", text: result.message });
  }

  async function setOrderStatus(orderId: number, status: string) {
    const result = await ownerApi<{ ok: true }>(`/api/owner/cafe/orders/${orderId}`, { method: "PATCH", csrf, body: { status } });
    handleResult(
      result.ok
        ? { tone: "success", text: status === "cancelled" ? `Order #${orderId} cancelled and refunded.` : `Order #${orderId} → ${STATUS_LABEL[status]}.` }
        : { tone: "error", text: result.message },
    );
  }

  const activeOrders = orders.filter((o) => o.status !== "served");
  const priceValid = parseRupeesToPaise(price) !== null;

  return (
    <div className="space-y-6">
      {message && (
        <Notice tone={message.tone} theme="light">
          {message.text}
        </Notice>
      )}

      <section className="card-light p-5" aria-labelledby="cafe-orders-heading">
        <h2 id="cafe-orders-heading" className="font-display text-xl font-semibold tracking-tight">
          Orders
        </h2>
        <p className="mt-1 text-sm text-ink-soft">Members pay from prepaid credit. Cancelling refunds the order in full.</p>
        {orders.length === 0 ? (
          <p className="mt-4 text-sm text-ink-soft">No orders yet. They appear here the moment a member orders.</p>
        ) : (
          <>
            <ul className="mt-3 divide-y divide-paper-line">
              {activeOrders.map((order) => (
                <li key={order.id} className="flex flex-wrap items-center gap-2 py-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="font-semibold">
                      #{order.id} · {order.memberName}
                      {order.tableId ? <span className="font-normal text-ink-soft"> · table #{order.tableId}</span> : null}
                    </p>
                    <p className="text-sm text-ink-soft">
                      {order.items.map((i) => `${i.qty}× ${i.name}`).join(", ")} · {formatDateTime(order.createdAt)}
                    </p>
                    {order.note && <p className="text-xs text-ink-soft">Note: {order.note}</p>}
                  </div>
                  <p className="font-display font-semibold">{formatPaise(order.totalPaise)}</p>
                  <span className={`eyebrow w-24 text-center ${order.status === "cancelled" ? "text-cue-600" : order.status === "served" ? "text-felt-600" : "text-brass-700"}`}>
                    {STATUS_LABEL[order.status] ?? order.status}
                  </span>
                  {order.status === "placed" && (
                    <button type="button" className="btn btn-felt btn-sm" onClick={() => void setOrderStatus(order.id, "preparing")}>
                      Start preparing
                    </button>
                  )}
                  {(order.status === "placed" || order.status === "preparing") && (
                    <>
                      <button type="button" className="btn btn-outline-light btn-sm" onClick={() => void setOrderStatus(order.id, "served")}>
                        Mark served
                      </button>
                      <button type="button" className="btn btn-danger-light btn-sm" onClick={() => void setOrderStatus(order.id, "cancelled")}>
                        Cancel + refund
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
            {orders.filter((o) => o.status === "served").length > 0 && (
              <p className="mt-2 text-xs text-ink-soft">
                {orders.filter((o) => o.status === "served").length} served order(s) hidden — reload for the full list in Bills.
              </p>
            )}
          </>
        )}
      </section>

      <section className="card-light p-5" aria-labelledby="cafe-menu-heading">
        <h2 id="cafe-menu-heading" className="font-display text-xl font-semibold tracking-tight">
          Menu
        </h2>
        {items.length === 0 ? (
          <p className="mt-3 text-sm text-ink-soft">No items yet. Add your first below.</p>
        ) : (
          <ul className="divide-y divide-paper-line">
            {items.map((item) => (
              <ItemRow key={`${item.id}:${item.pricePaise}:${item.isAvailable}`} item={item} csrf={csrf} onResult={handleResult} />
            ))}
          </ul>
        )}

        <form onSubmit={addItem} className="mt-4 space-y-3 border-t border-paper-line pt-4" noValidate>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="cafe-new-name" className="label-light">Item name</label>
              <input id="cafe-new-name" className="field-light" maxLength={60} placeholder="Cold Coffee" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <label htmlFor="cafe-new-price" className="label-light">Price (₹)</label>
              <input id="cafe-new-price" className="field-light" inputMode="decimal" placeholder="80" value={price} onChange={(e) => setPrice(e.target.value)} />
            </div>
            <div>
              <label htmlFor="cafe-new-category" className="label-light">Category</label>
              <select id="cafe-new-category" className="field-light" value={category} onChange={(e) => setCategory(e.target.value)}>
                {["Cafe", "Drinks", "Snacks", "Desserts", "Mains"].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="cafe-new-icon" className="label-light">Icon (emoji, optional)</label>
              <input id="cafe-new-icon" className="field-light" maxLength={8} placeholder="☕" value={icon} onChange={(e) => setIcon(e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="cafe-new-desc" className="label-light">Description (optional)</label>
              <input id="cafe-new-desc" className="field-light" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
          </div>
          <button type="submit" className="btn btn-felt" disabled={busy || !name.trim() || !priceValid}>
            {busy ? "Adding…" : "Add cafe item"}
          </button>
        </form>
      </section>
    </div>
  );
}
