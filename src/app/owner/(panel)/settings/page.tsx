import type { Metadata } from "next";
import { csrfToken, requireOwner } from "@/lib/security/auth";
import { listGameTypes, listTablesWithGames } from "@/lib/services/games";
import { getSettings } from "@/lib/services/settings";
import { GamesManager } from "../../_components/GamesManager";
import { RateForm, TablesManager } from "../../_components/SettingsForms";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings" };

export default async function OwnerSettingsPage() {
  const auth = await requireOwner();
  const [club, tables, games, token] = await Promise.all([getSettings(), listTablesWithGames(), listGameTypes(), csrfToken(auth.csrfBinding)]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-ink-soft">Games with their own per-minute prices, the tables each game runs on, extra-player charges and lights.</p>
      </div>

      <section className="card-light p-5" aria-labelledby="rate-heading">
        <h2 id="rate-heading" className="font-display text-xl font-semibold tracking-tight">
          Club rate (per minute)
        </h2>
        <p className="mb-4 mt-1 text-sm text-ink-soft">
          The base rate covers the first “base players”. Every extra player adds the extra charge per minute — switch
          that off here or per table if you want a flat rate. Lights turn on automatically when a game starts and off
          when it ends.
        </p>
        <RateForm
          key={`${club.ratePerMinPaise}:${club.extraPlayerRatePerMinPaise}:${club.extraPlayerChargeEnabled}:${club.basePlayers}:${club.maxPlayers}:${club.minBalancePaise}:${club.lightOffDelaySeconds}:${club.lightManualHoldMinutes}`}
          settings={{
            ratePerMinPaise: club.ratePerMinPaise,
            extraPlayerRatePerMinPaise: club.extraPlayerRatePerMinPaise,
            extraPlayerChargeEnabled: club.extraPlayerChargeEnabled,
            basePlayers: club.basePlayers,
            maxPlayers: club.maxPlayers,
            minBalancePaise: club.minBalancePaise,
            lightOffDelaySeconds: club.lightOffDelaySeconds,
            lightManualHoldMinutes: club.lightManualHoldMinutes,
          }}
          csrf={token}
        />
      </section>

      <section className="card-light p-5" aria-labelledby="games-heading">
        <h2 id="games-heading" className="font-display text-xl font-semibold tracking-tight">
          Games at your club
        </h2>
        <p className="mb-2 mt-1 text-sm text-ink-soft">
          Add the games you offer — Pool, Snooker, PlayStation, Chess Board or anything else — and set each game&rsquo;s
          per-minute price here once. Tables inherit their game&rsquo;s rate unless you override it on the table itself. Each table&apos;s QR code is in the Tables section below — print it and stick it by the table so members can scan and take a slot.
        </p>
        <GamesManager games={games} csrf={token} />
      </section>

      <section className="card-light p-5" aria-labelledby="tables-heading">
        <h2 id="tables-heading" className="font-display text-xl font-semibold tracking-tight">
          Tables &amp; their own rates
        </h2>
        <p className="mb-2 mt-1 text-sm text-ink-soft">
          Each table hosts one game (pick it in “Rate &amp; light”). It can also have its own ₹/min rate, extra-player charge, player limits and light device. Blank means
          “use the game&rsquo;s rate”. Closed tables are hidden from members.
        </p>
        <TablesManager
          games={games}
          tables={tables.map((table) => ({
            id: table.id,
            name: table.name,
            gameId: table.gameId,
            gameName: table.gameName,
            isActive: table.isActive,
            inUse: table.game !== null,
            lightOn: table.lightOn,
            lightEnabled: table.lightEnabled,
            lightDeviceId: table.lightDeviceId,
            rateOverridePaise: table.ratePerMinOverridePaise,
            extraRateOverridePaise: table.extraRateOverridePaise,
            extraEnabledOverride: table.extraEnabledOverride,
            basePlayersOverride: table.basePlayersOverride,
            maxPlayersOverride: table.maxPlayersOverride,
            effectiveRatePerMinPaise: table.ratePerMinPaise,
            effectiveExtraPerMinPaise: table.extraPlayerRatePerMinPaise,
            effectiveBasePlayers: table.basePlayers,
            effectiveMaxPlayers: table.maxPlayers,
          }))}
          csrf={token}
        />
      </section>
    </div>
  );
}
