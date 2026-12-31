"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Notice } from "@/components/Notice";
import { costForMinutes, isValidHourlyRate } from "@/lib/billing";
import { formatPaise, paiseToInputValue, parseRupeesToPaise } from "@/lib/money";
import { ownerApi } from "./api";

type Message = { tone: "success" | "error"; text: string } | null;

/** Hourly rate and minimum balance. */
export function RateForm({
  hourlyRatePaise,
  minBalancePaise,
  csrf,
}: {
  hourlyRatePaise: number;
  minBalancePaise: number;
  csrf: string;
}) {
  const router = useRouter();
  const [rate, setRate] = useState(paiseToInputValue(hourlyRatePaise));
  const [minimum, setMinimum] = useState(paiseToInputValue(minBalancePaise));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  const ratePaise = parseRupeesToPaise(rate);
  const perMinute = ratePaise !== null && isValidHourlyRate(ratePaise) ? costForMinutes(1, ratePaise) : null;
  const unchanged = rate === paiseToInputValue(hourlyRatePaise) && minimum === paiseToInputValue(minBalancePaise);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await ownerApi<{ changed: boolean }>("/api/owner/settings", {
      method: "PUT",
      csrf,
      body: { hourlyRateRupees: rate, minBalanceRupees: minimum },
    });
    setBusy(false);
    if (!result.ok) {
      setMessage({ tone: "error", text: result.message });
      return;
    }
    setMessage({
      tone: "success",
      text: result.data.changed ? "Saved. Games started from now on use the new settings." : "Nothing to change.",
    });
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="hourly-rate" className="label-light">
            Hourly rate (₹)
          </label>
          <input
            id="hourly-rate"
            className="field-light"
            inputMode="decimal"
            autoComplete="off"
            value={rate}
            onChange={(event) => setRate(event.target.value)}
            aria-describedby="hourly-rate-hint"
          />
          <p id="hourly-rate-hint" className="mt-1.5 text-sm text-ink-soft">
            {perMinute !== null
              ? `Members pay about ${formatPaise(perMinute)} per minute.`
              : "Enter a rate in rupees, for example 200."}
          </p>
        </div>
        <div>
          <label htmlFor="min-balance" className="label-light">
            Minimum balance to start (₹)
          </label>
          <input
            id="min-balance"
            className="field-light"
            inputMode="decimal"
            autoComplete="off"
            value={minimum}
            onChange={(event) => setMinimum(event.target.value)}
            aria-describedby="min-balance-hint"
          />
          <p id="min-balance-hint" className="mt-1.5 text-sm text-ink-soft">
            Members with less credit than this cannot start a game.
          </p>
        </div>
      </div>
      {message && (
        <Notice tone={message.tone} theme="light">
          {message.text}
        </Notice>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-felt" disabled={busy || unchanged}>
          {busy ? "Saving…" : "Save rate settings"}
        </button>
        <p className="text-sm text-ink-soft">Games already running keep the rate they started with.</p>
      </div>
    </form>
  );
}

interface TableItem {
  id: number;
  name: string;
  isActive: boolean;
  inUse: boolean;
}

function TableRow({
  table,
  csrf,
  onResult,
}: {
  table: TableItem;
  csrf: string;
  onResult: (message: Message) => void;
}) {
  const [name, setName] = useState(table.name);
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();
  const dirty = trimmed.length > 0 && trimmed !== table.name;

  async function patch(body: Record<string, unknown>, success: string) {
    if (busy) return;
    setBusy(true);
    const result = await ownerApi<{ ok: true }>("/api/owner/tables", { method: "PATCH", csrf, body: { id: table.id, ...body } });
    setBusy(false);
    onResult(result.ok ? { tone: "success", text: success } : { tone: "error", text: result.message });
  }

  return (
    <li className="flex flex-wrap items-center gap-2 py-3">
      <input
        className="field-light min-w-0 flex-1 basis-40"
        value={name}
        maxLength={30}
        onChange={(event) => setName(event.target.value)}
        aria-label={`Name of ${table.name}`}
      />
      {dirty && (
        <button type="button" className="btn btn-felt btn-sm" disabled={busy} onClick={() => patch({ name: trimmed }, `Renamed to ${trimmed}.`)}>
          Save name
        </button>
      )}
      <span className={`eyebrow w-16 text-center ${table.inUse ? "text-cue-600" : table.isActive ? "text-felt-600" : "text-ink-soft"}`}>
        {table.inUse ? "In use" : table.isActive ? "Open" : "Closed"}
      </span>
      <button
        type="button"
        className="btn btn-outline-light btn-sm"
        disabled={busy || (table.inUse && table.isActive)}
        title={table.inUse && table.isActive ? "Stop the running game first" : undefined}
        onClick={() =>
          patch(
            { isActive: !table.isActive },
            table.isActive ? `${table.name} is closed. Members no longer see it.` : `${table.name} is open for play.`,
          )
        }
      >
        {table.isActive ? "Close table" : "Open table"}
      </button>
    </li>
  );
}

/** Add, rename, open and close tables. */
export function TablesManager({ tables, csrf }: { tables: TableItem[]; csrf: string }) {
  const router = useRouter();
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  function handleResult(next: Message) {
    setMessage(next);
    if (next?.tone === "success") router.refresh();
  }

  async function addTable(event: FormEvent) {
    event.preventDefault();
    const name = newName.trim();
    if (!name || busy) return;
    setBusy(true);
    const result = await ownerApi<{ ok: true }>("/api/owner/tables", { method: "POST", csrf, body: { name } });
    setBusy(false);
    if (result.ok) setNewName("");
    handleResult(result.ok ? { tone: "success", text: `${name} added.` } : { tone: "error", text: result.message });
  }

  return (
    <div className="space-y-4">
      {tables.length === 0 ? (
        <p className="text-sm text-ink-soft">No tables yet. Add your first table below.</p>
      ) : (
        <ul className="divide-y divide-paper-line">
          {tables.map((table) => (
            <TableRow key={`${table.id}:${table.name}:${table.isActive}`} table={table} csrf={csrf} onResult={handleResult} />
          ))}
        </ul>
      )}
      {message && (
        <Notice tone={message.tone} theme="light">
          {message.text}
        </Notice>
      )}
      <form onSubmit={addTable} className="flex flex-wrap items-end gap-2 border-t border-paper-line pt-4" noValidate>
        <div className="min-w-0 flex-1 basis-48">
          <label htmlFor="new-table" className="label-light">
            Add a table
          </label>
          <input
            id="new-table"
            className="field-light"
            maxLength={30}
            placeholder="Table 7"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-felt" disabled={busy || newName.trim().length === 0}>
          {busy ? "Adding…" : "Add table"}
        </button>
      </form>
    </div>
  );
}
