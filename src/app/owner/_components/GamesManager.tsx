"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { gameIconFor, Icon } from "@/components/Icon";
import { Notice } from "@/components/Notice";
import { formatPaiseShort, paiseToInputValue } from "@/lib/money";
import type { GameType } from "@/lib/services/games";
import { ownerApi } from "./api";

type Message = { tone: "success" | "error"; text: string } | null;

function PricingFields({
  idPrefix,
  rate,
  setRate,
  extra,
  setExtra,
  extraEnabled,
  setExtraEnabled,
  basePlayers,
  setBasePlayers,
  maxPlayers,
  setMaxPlayers,
}: {
  idPrefix: string;
  rate: string;
  setRate: (v: string) => void;
  extra: string;
  setExtra: (v: string) => void;
  extraEnabled: boolean;
  setExtraEnabled: (v: boolean) => void;
  basePlayers: string;
  setBasePlayers: (v: string) => void;
  maxPlayers: string;
  setMaxPlayers: (v: string) => void;
}) {
  return (
    <>
      <div>
        <label htmlFor={`${idPrefix}-rate`} className="label-light">
          Base rate (₹ per minute)
        </label>
        <input id={`${idPrefix}-rate`} className="field-light" inputMode="decimal" autoComplete="off" value={rate} onChange={(e) => setRate(e.target.value)} />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-extra`} className="label-light">
          Extra player (₹/min each)
        </label>
        <input id={`${idPrefix}-extra`} className="field-light" inputMode="decimal" autoComplete="off" disabled={!extraEnabled} value={extra} onChange={(e) => setExtra(e.target.value)} />
        <label className="mt-2 flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={extraEnabled} onChange={(e) => setExtraEnabled(e.target.checked)} className="h-4 w-4" />
          Charge extra players (optional)
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${idPrefix}-base`} className="label-light">
            Base players
          </label>
          <select id={`${idPrefix}-base`} className="field-light" value={basePlayers} onChange={(e) => setBasePlayers(e.target.value)}>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${idPrefix}-max`} className="label-light">
            Max players
          </label>
          <select id={`${idPrefix}-max`} className="field-light" value={maxPlayers} onChange={(e) => setMaxPlayers(e.target.value)}>
            {[2, 3, 4, 5, 6, 8, 10, 12].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
      </div>
    </>
  );
}

function GameCard({ game, csrf, onResult }: { game: GameType; csrf: string; onResult: (message: Message) => void }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(game.name);
  const [description, setDescription] = useState(game.description ?? "");
  const [rate, setRate] = useState(paiseToInputValue(game.ratePerMinPaise));
  const [extra, setExtra] = useState(paiseToInputValue(game.extraPlayerRatePerMinPaise));
  const [extraEnabled, setExtraEnabled] = useState(game.extraPlayerChargeEnabled);
  const [basePlayers, setBasePlayers] = useState(String(game.basePlayers));
  const [maxPlayers, setMaxPlayers] = useState(String(game.maxPlayers));
  const [isActive, setIsActive] = useState(game.isActive);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const result = await ownerApi<{ ok: true }>(`/api/owner/games/${game.id}`, {
      method: "PATCH",
      csrf,
      body: {
        name: name.trim(),
        description: description.trim() || null,
        ratePerMinRupees: rate,
        extraPlayerRatePerMinRupees: extraEnabled ? extra : "0",
        extraPlayerChargeEnabled: extraEnabled,
        basePlayers: Number(basePlayers),
        maxPlayers: Number(maxPlayers),
        isActive,
      },
    });
    setBusy(false);
    onResult(
      result.ok
        ? { tone: "success", text: `${game.name} updated. New games on its tables use the new rate; running games keep theirs.` }
        : { tone: "error", text: result.message },
    );
    if (result.ok) {
      setEditing(false);
      router.refresh();
    }
  }

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-10 flex-none place-items-center rounded-full border border-paper-line bg-paper-sunk text-felt-700" aria-hidden>
          <Icon name={gameIconFor(game.name)} className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-base font-semibold">{game.name}</p>
          <p className="truncate text-xs text-ink-soft">{game.description ?? "No description"}</p>
        </div>
        <div className="text-right">
          <p className="text-sm font-semibold tabular-nums">
            {formatPaiseShort(game.ratePerMinPaise)}/min
            {game.extraPlayerChargeEnabled && game.extraPlayerRatePerMinPaise > 0 ? ` +${formatPaiseShort(game.extraPlayerRatePerMinPaise)} extra` : ""}
          </p>
          <p className="text-xs tabular-nums text-ink-soft">
            base {game.basePlayers} · max {game.maxPlayers} · {game.tableCount} table{game.tableCount === 1 ? "" : "s"}
          </p>
        </div>
        <span className={`eyebrow w-14 text-center ${game.isActive ? "text-felt-600" : "text-ink-soft"}`}>{game.isActive ? "Active" : "Off"}</span>
        <button type="button" className="btn btn-outline-light btn-sm" onClick={() => setEditing((v) => !v)} aria-expanded={editing}>
          {editing ? "Close" : "Edit rate"}
        </button>
      </div>

      {editing && (
        <form onSubmit={save} className="mt-3 rounded-xl border border-paper-line bg-paper-sunk p-3" noValidate>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`game-${game.id}-name`} className="label-light">
                Game name
              </label>
              <input id={`game-${game.id}-name`} className="field-light" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <label htmlFor={`game-${game.id}-desc`} className="label-light">
                Description (optional)
              </label>
              <input id={`game-${game.id}-desc`} className="field-light" maxLength={200} placeholder="Shown to members under the game name" value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <PricingFields
              idPrefix={`game-${game.id}`}
              rate={rate}
              setRate={setRate}
              extra={extra}
              setExtra={setExtra}
              extraEnabled={extraEnabled}
              setExtraEnabled={setExtraEnabled}
              basePlayers={basePlayers}
              setBasePlayers={setBasePlayers}
              maxPlayers={maxPlayers}
              setMaxPlayers={setMaxPlayers}
            />
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="h-4 w-4" />
            Active — members can start this game on its tables
          </label>
          <div className="mt-3 flex items-center gap-2">
            <button type="submit" className="btn btn-felt btn-sm" disabled={busy || name.trim().length === 0}>
              {busy ? "Saving…" : `Save ${game.name}`}
            </button>
            <p className="text-xs text-ink-soft">Applies to games started from now on.</p>
          </div>
        </form>
      )}
    </li>
  );
}

/** Add and price the games the club offers (Pool, Snooker, PlayStation, Chess, …). */
export function GamesManager({ games, csrf }: { games: GameType[]; csrf: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [rate, setRate] = useState("");
  const [extra, setExtra] = useState("1");
  const [extraEnabled, setExtraEnabled] = useState(true);
  const [basePlayers, setBasePlayers] = useState("2");
  const [maxPlayers, setMaxPlayers] = useState("4");

  function handleResult(next: Message) {
    setMessage(next);
    if (next?.tone === "success") router.refresh();
  }

  async function addGame(event: FormEvent) {
    event.preventDefault();
    if (busy || name.trim().length === 0) return;
    setBusy(true);
    const result = await ownerApi<{ ok: true }>("/api/owner/games", {
      method: "POST",
      csrf,
      body: {
        name: name.trim(),
        description: description.trim() || null,
        ...(rate.trim() ? { ratePerMinRupees: rate.trim() } : {}),
        extraPlayerRatePerMinRupees: extraEnabled ? extra : "0",
        extraPlayerChargeEnabled: extraEnabled,
        basePlayers: Number(basePlayers),
        maxPlayers: Number(maxPlayers),
      },
    });
    setBusy(false);
    if (result.ok) {
      setName("");
      setDescription("");
      setRate("");
    }
    handleResult(
      result.ok
        ? { tone: "success", text: `${name.trim()} added. Assign it to a table below to start using it.` }
        : { tone: "error", text: result.message },
    );
  }

  return (
    <div className="space-y-4">
      {games.length === 0 ? (
        <p className="text-sm text-ink-soft">No games yet. Add your first game below — for example Pool, PlayStation or Chess Board.</p>
      ) : (
        <ul className="divide-y divide-paper-line">
          {games.map((game) => (
            <GameCard
              key={`${game.id}:${game.name}:${game.ratePerMinPaise}:${game.extraPlayerRatePerMinPaise}:${game.extraPlayerChargeEnabled}:${game.basePlayers}:${game.maxPlayers}:${game.isActive}:${game.description ?? ""}`}
              game={game}
              csrf={csrf}
              onResult={handleResult}
            />
          ))}
        </ul>
      )}
      {message && (
        <Notice tone={message.tone} theme="light">
          {message.text}
        </Notice>
      )}
      <form onSubmit={addGame} className="border-t border-paper-line pt-4" noValidate>
        <h3 className="font-display text-lg font-semibold">Add a game</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="new-game-name" className="label-light">
              Game name
            </label>
            <input id="new-game-name" className="field-light" maxLength={40} placeholder="e.g. Pool, PlayStation, Chess Board" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label htmlFor="new-game-desc" className="label-light">
              Description (optional)
            </label>
            <input id="new-game-desc" className="field-light" maxLength={200} placeholder="Shown to members" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <PricingFields
            idPrefix="new-game"
            rate={rate}
            setRate={setRate}
            extra={extra}
            setExtra={setExtra}
            extraEnabled={extraEnabled}
            setExtraEnabled={setExtraEnabled}
            basePlayers={basePlayers}
            setBasePlayers={setBasePlayers}
            maxPlayers={maxPlayers}
            setMaxPlayers={setMaxPlayers}
          />
        </div>
        <p className="mt-2 text-sm text-ink-soft">Leave the base rate blank to use the club rate. After adding, assign the game to a table in “Tables &amp; their own rates” below.</p>
        <button type="submit" className="btn btn-felt mt-3" disabled={busy || name.trim().length === 0}>
          {busy ? "Adding…" : "Add game"}
        </button>
      </form>
    </div>
  );
}
