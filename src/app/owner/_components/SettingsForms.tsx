"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Notice } from "@/components/Notice";
import { effectiveRatePerMin, isValidMinBalance, isValidRatePerMin } from "@/lib/billing";
import { formatPaiseShort, paiseToInputValue, parseRupeesToPaise } from "@/lib/money";
import type { GameType } from "@/lib/services/games";
import { ownerApi } from "./api";
import { TableQrButton } from "./TableQrButton";

type Message = { tone: "success" | "error"; text: string } | null;

export interface ClubSettingsFormValue {
  ratePerMinPaise: number;
  extraPlayerRatePerMinPaise: number;
  extraPlayerChargeEnabled: boolean;
  basePlayers: number;
  maxPlayers: number;
  minBalancePaise: number;
  lightOffDelaySeconds: number;
  lightManualHoldMinutes: number;
}

/** Club-default per-minute pricing, minimum balance and light timings. */
export function RateForm({ settings, csrf }: { settings: ClubSettingsFormValue; csrf: string }) {
  const router = useRouter();
  const [rate, setRate] = useState(paiseToInputValue(settings.ratePerMinPaise));
  const [extraEnabled, setExtraEnabled] = useState(settings.extraPlayerChargeEnabled);
  const [extra, setExtra] = useState(paiseToInputValue(settings.extraPlayerRatePerMinPaise));
  const [basePlayers, setBasePlayers] = useState(String(settings.basePlayers));
  const [maxPlayers, setMaxPlayers] = useState(String(settings.maxPlayers));
  const [minimum, setMinimum] = useState(paiseToInputValue(settings.minBalancePaise));
  const [lightDelay, setLightDelay] = useState(String(settings.lightOffDelaySeconds));
  const [manualHold, setManualHold] = useState(String(settings.lightManualHoldMinutes));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  const ratePaise = parseRupeesToPaise(rate);
  const extraPaise = parseRupeesToPaise(extra);
  const preview =
    ratePaise !== null && isValidRatePerMin(ratePaise) && extraPaise !== null
      ? effectiveRatePerMin(
          { baseRatePerMinPaise: ratePaise, extraPlayerRatePerMinPaise: extraEnabled ? extraPaise : 0, extraPlayerChargeEnabled: extraEnabled, basePlayers: Number(basePlayers) || 2 },
          (Number(basePlayers) || 2) + 1,
        )
      : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await ownerApi<{ changed: boolean }>("/api/owner/settings", {
      method: "PUT",
      csrf,
      body: {
        ratePerMinRupees: rate,
        extraPlayerRatePerMinRupees: extraEnabled ? extra : "0",
        extraPlayerChargeEnabled: extraEnabled,
        basePlayers: Number(basePlayers),
        maxPlayers: Number(maxPlayers),
        minBalanceRupees: minimum,
        lightOffDelaySeconds: Number(lightDelay),
        lightManualHoldMinutes: Number(manualHold),
      },
    });
    setBusy(false);
    if (!result.ok) {
      setMessage({ tone: "error", text: result.message });
      return;
    }
    setMessage({
      tone: "success",
      text: result.data.changed ? "Saved. New games use these rates; running games keep theirs." : "Nothing to change.",
    });
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="rate-per-min" className="label-light">
            Base rate (₹ per minute)
          </label>
          <input
            id="rate-per-min"
            className="field-light"
            inputMode="decimal"
            autoComplete="off"
            value={rate}
            onChange={(event) => setRate(event.target.value)}
            aria-describedby="rate-per-min-hint"
          />
          <p id="rate-per-min-hint" className="mt-1.5 text-sm text-ink-soft">
            {ratePaise !== null && isValidRatePerMin(ratePaise)
              ? `With one extra player that becomes ${formatPaiseShort(preview ?? ratePaise)}/min.`
              : "Example: 5 means ₹5 per minute."}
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
            Members with less credit than this cannot start.{" "}
            {parseRupeesToPaise(minimum) !== null && isValidMinBalance(parseRupeesToPaise(minimum) as number) ? "" : "Enter ₹0 or more."}
          </p>
        </div>
        <div>
          <label htmlFor="extra-rate" className="label-light">
            Extra player charge (₹/min each)
          </label>
          <input
            id="extra-rate"
            className="field-light"
            inputMode="decimal"
            autoComplete="off"
            value={extra}
            disabled={!extraEnabled}
            onChange={(event) => setExtra(event.target.value)}
          />
          <label className="mt-2 flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={extraEnabled} onChange={(event) => setExtraEnabled(event.target.checked)} className="h-4 w-4" />
            Charge extra players (optional feature)
          </label>
          <p className="mt-1.5 text-sm text-ink-soft">Example: ₹1 — a 3rd player pays base + ₹1/min when they join.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="base-players" className="label-light">
              Base players
            </label>
            <select id="base-players" className="field-light" value={basePlayers} onChange={(event) => setBasePlayers(event.target.value)}>
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="max-players" className="label-light">
              Max players
            </label>
            <select id="max-players" className="field-light" value={maxPlayers} onChange={(event) => setMaxPlayers(event.target.value)}>
              {[2, 3, 4, 5, 6, 8, 10].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <p className="col-span-2 text-sm text-ink-soft">Base rate covers up to “base players”; every player above that adds the extra charge.</p>
        </div>
        <div>
          <label htmlFor="light-delay" className="label-light">
            Light off delay after a game (seconds)
          </label>
          <input id="light-delay" className="field-light" inputMode="numeric" value={lightDelay} onChange={(event) => setLightDelay(event.target.value)} />
          <p className="mt-1.5 text-sm text-ink-soft">0 = lights go off the moment the game ends.</p>
        </div>
        <div>
          <label htmlFor="light-hold" className="label-light">
            Manual light override hold (minutes)
          </label>
          <input id="light-hold" className="field-light" inputMode="numeric" value={manualHold} onChange={(event) => setManualHold(event.target.value)} />
          <p className="mt-1.5 text-sm text-ink-soft">After you flip a light by hand, auto-sync waits this long.</p>
        </div>
      </div>
      {message && (
        <Notice tone={message.tone} theme="light">
          {message.text}
        </Notice>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-felt" disabled={busy}>
          {busy ? "Saving…" : "Save rate settings"}
        </button>
        <p className="text-sm text-ink-soft">Games already running keep the rate they started with.</p>
      </div>
    </form>
  );
}

export interface TableItem {
  id: number;
  name: string;
  gameId: number | null;
  gameName: string | null;
  isActive: boolean;
  inUse: boolean;
  lightOn: boolean;
  lightEnabled: boolean;
  lightDeviceId: string | null;
  rateOverridePaise: number | null;
  extraRateOverridePaise: number | null;
  extraEnabledOverride: boolean | null;
  basePlayersOverride: number | null;
  maxPlayersOverride: number | null;
  effectiveRatePerMinPaise: number;
  effectiveExtraPerMinPaise: number;
  effectiveBasePlayers: number;
  effectiveMaxPlayers: number;
}

function overrideInput(value: number | null): string {
  return value === null ? "" : paiseToInputValue(value);
}

function TableRow({
  table,
  games,
  csrf,
  onResult,
}: {
  table: TableItem;
  games: GameType[];
  csrf: string;
  onResult: (message: Message) => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(table.name);
  const [busy, setBusy] = useState(false);
  const [showPricing, setShowPricing] = useState(false);
  const [rate, setRate] = useState(overrideInput(table.rateOverridePaise));
  const [extraRate, setExtraRate] = useState(overrideInput(table.extraRateOverridePaise));
  const [extraEnabled, setExtraEnabled] = useState(String(table.extraEnabledOverride ?? "club"));
  const [basePlayers, setBasePlayers] = useState(table.basePlayersOverride === null ? "" : String(table.basePlayersOverride));
  const [maxPlayers, setMaxPlayers] = useState(table.maxPlayersOverride === null ? "" : String(table.maxPlayersOverride));
  const [deviceId, setDeviceId] = useState(table.lightDeviceId ?? "");
  const [lightEnabled, setLightEnabled] = useState(table.lightEnabled);
  const [gameId, setGameId] = useState(table.gameId === null ? "" : String(table.gameId));
  const trimmed = name.trim();
  const dirty = trimmed.length > 0 && trimmed !== table.name;

  async function patch(body: Record<string, unknown>, success: string) {
    if (busy) return;
    setBusy(true);
    const result = await ownerApi<{ ok: true }>("/api/owner/tables", { method: "PATCH", csrf, body: { id: table.id, ...body } });
    setBusy(false);
    onResult(result.ok ? { tone: "success", text: success } : { tone: "error", text: result.message });
    if (result.ok) router.refresh();
  }

  async function savePricing() {
    await patch(
      {
        ratePerMinRupees: rate.trim() === "" ? null : rate,
        extraPlayerRatePerMinRupees: extraRate.trim() === "" ? null : extraRate,
        extraPlayerChargeEnabled: extraEnabled === "club" ? null : extraEnabled === "on",
        basePlayers: basePlayers.trim() === "" ? null : Number(basePlayers),
        maxPlayers: maxPlayers.trim() === "" ? null : Number(maxPlayers),
        gameId: gameId === "" ? null : Number(gameId),
        lightDeviceId: deviceId.trim() === "" ? null : deviceId.trim(),
        lightEnabled,
      },
      `${table.name} pricing saved. Blank fields use the club rate.`,
    );
  }

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="field-light min-w-0 flex-1 basis-40"
          value={name}
          maxLength={30}
          onChange={(event) => setName(event.target.value)}
          aria-label={`Name of ${table.name}`}
        />
        {dirty && (
          <button type="button" className="btn btn-felt btn-sm" disabled={busy} onClick={() => void patch({ name: trimmed }, `Renamed to ${trimmed}.`)}>
            Save name
          </button>
        )}
        <span className={`eyebrow w-20 text-center ${table.inUse ? "text-cue-600" : table.isActive ? "text-felt-600" : "text-ink-soft"}`}>
          {table.inUse ? "In use" : table.isActive ? "Open" : "Closed"}
        </span>
        <span className="text-xs text-ink-soft">
          {formatPaiseShort(table.effectiveRatePerMinPaise)}/min · light {table.lightOn ? "on" : "off"} · {table.gameName ?? "No game"}
        </span>
        <TableQrButton tableId={table.id} tableName={table.name} gameName={table.gameName} />
        <button type="button" className="btn btn-outline-light btn-sm" onClick={() => setShowPricing((v) => !v)} aria-expanded={showPricing}>
          {showPricing ? "Hide rate" : "Rate & light"}
        </button>
        <button
          type="button"
          className="btn btn-outline-light btn-sm"
          disabled={busy || (table.inUse && table.isActive)}
          title={table.inUse && table.isActive ? "Stop the running game first" : undefined}
          onClick={() =>
            void patch(
              { isActive: !table.isActive },
              table.isActive ? `${table.name} is closed. Members no longer see it.` : `${table.name} is open for play.`,
            )
          }
        >
          {table.isActive ? "Close table" : "Open table"}
        </button>
      </div>

      {showPricing && (
        <div className="mt-3 rounded-xl border border-paper-line bg-paper-sunk p-3">
          <p className="text-sm text-ink-soft">
            Effective now: {formatPaiseShort(table.effectiveRatePerMinPaise)}/min base (+{formatPaiseShort(table.effectiveExtraPerMinPaise)}/min per extra
            player), base {table.effectiveBasePlayers} players, max {table.effectiveMaxPlayers}. Leave a field blank to use the game&rsquo;s rate (or the club rate when no game is assigned).
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label-light" htmlFor={`rate-${table.id}`}>Rate ₹/min</label>
              <input id={`rate-${table.id}`} className="field-light" inputMode="decimal" placeholder="Club rate" value={rate} onChange={(e) => setRate(e.target.value)} />
            </div>
            <div>
              <label className="label-light" htmlFor={`extra-${table.id}`}>Extra player ₹/min</label>
              <input id={`extra-${table.id}`} className="field-light" inputMode="decimal" placeholder="Club rate" value={extraRate} onChange={(e) => setExtraRate(e.target.value)} />
            </div>
            <div>
              <label className="label-light" htmlFor={`extra-on-${table.id}`}>Extra-player charge</label>
              <select id={`extra-on-${table.id}`} className="field-light" value={extraEnabled} onChange={(e) => setExtraEnabled(e.target.value)}>
                <option value="club">Club setting</option>
                <option value="on">On for this table</option>
                <option value="off">Off for this table</option>
              </select>
            </div>
            <div>
              <label className="label-light" htmlFor={`basep-${table.id}`}>Base players</label>
              <input id={`basep-${table.id}`} className="field-light" inputMode="numeric" placeholder="Club" value={basePlayers} onChange={(e) => setBasePlayers(e.target.value)} />
            </div>
            <div>
              <label className="label-light" htmlFor={`maxp-${table.id}`}>Max players</label>
              <input id={`maxp-${table.id}`} className="field-light" inputMode="numeric" placeholder="Club" value={maxPlayers} onChange={(e) => setMaxPlayers(e.target.value)} />
            </div>
            <div>
              <label className="label-light" htmlFor={`game-${table.id}`}>Game on this table</label>
              <select id={`game-${table.id}`} className="field-light" value={gameId} onChange={(e) => setGameId(e.target.value)}>
                <option value="">No game assigned</option>
                {games
                  .filter((g) => g.isActive || g.id === table.gameId)
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="label-light" htmlFor={`device-${table.id}`}>Light device ID</label>
              <input id={`device-${table.id}`} className="field-light" placeholder="relay-1" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} />
            </div>
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={lightEnabled} onChange={(e) => setLightEnabled(e.target.checked)} className="h-4 w-4" />
            Automatic light for this table (on at game start, off at game end)
          </label>
          <div className="mt-3 flex items-center gap-2">
            <button type="button" className="btn btn-felt btn-sm" disabled={busy} onClick={() => void savePricing()}>
              {busy ? "Saving…" : "Save this table's rate"}
            </button>
            <p className="text-xs text-ink-soft">Applies to games started from now on.</p>
          </div>
        </div>
      )}
    </li>
  );
}

/** Add, rename, open/close tables and manage each table's own per-minute rate + light. */
export function TablesManager({ tables, games, csrf }: { tables: TableItem[]; games: GameType[]; csrf: string }) {
  const router = useRouter();
  const [newName, setNewName] = useState("");
  const [newRate, setNewRate] = useState("");
  const [newGameId, setNewGameId] = useState("");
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
    const result = await ownerApi<{ ok: true }>("/api/owner/tables", {
      method: "POST",
      csrf,
      body: { name, ...(newRate.trim() ? { ratePerMinRupees: newRate.trim() } : {}), ...(newGameId ? { gameId: Number(newGameId) } : {}) },
    });
    setBusy(false);
    if (result.ok) {
      setNewName("");
      setNewRate("");
      setNewGameId("");
    }
    handleResult(result.ok ? { tone: "success", text: `${name} added.` } : { tone: "error", text: result.message });
  }

  return (
    <div className="space-y-4">
      {tables.length === 0 ? (
        <p className="text-sm text-ink-soft">No tables yet. Add your first table below.</p>
      ) : (
        <ul className="divide-y divide-paper-line">
          {tables.map((table) => (
            <TableRow key={`${table.id}:${table.name}:${table.isActive}:${table.gameId ?? 0}`} table={table} games={games} csrf={csrf} onResult={handleResult} />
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
          <input id="new-table" className="field-light" maxLength={30} placeholder="Table 7" value={newName} onChange={(event) => setNewName(event.target.value)} />
        </div>
        <div className="w-44">
          <label htmlFor="new-table-game" className="label-light">
            Game
          </label>
          <select id="new-table-game" className="field-light" value={newGameId} onChange={(event) => setNewGameId(event.target.value)}>
            <option value="">No game assigned</option>
            {games
              .filter((g) => g.isActive)
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
          </select>
        </div>
        <div className="w-36">
          <label htmlFor="new-table-rate" className="label-light">
            ₹/min (optional)
          </label>
          <input id="new-table-rate" className="field-light" inputMode="decimal" placeholder="Club rate" value={newRate} onChange={(event) => setNewRate(event.target.value)} />
        </div>
        <button type="submit" className="btn btn-felt" disabled={busy || newName.trim().length === 0}>
          {busy ? "Adding…" : "Add table"}
        </button>
      </form>
    </div>
  );
}
