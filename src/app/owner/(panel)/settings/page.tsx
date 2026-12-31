import type { Metadata } from "next";
import { csrfToken, requireOwner } from "@/lib/security/auth";
import { listTablesWithGames } from "@/lib/services/games";
import { getSettings } from "@/lib/services/settings";
import { RateForm, TablesManager } from "../../_components/SettingsForms";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings" };

export default async function OwnerSettingsPage() {
  const auth = await requireOwner();
  const [club, tables, token] = await Promise.all([getSettings(), listTablesWithGames(), csrfToken(auth.csrfBinding)]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-ink-soft">The price of play and the tables members can choose.</p>
      </div>

      <section className="card-light p-5" aria-labelledby="rate-heading">
        <h2 id="rate-heading" className="font-display text-xl font-semibold tracking-tight">
          Rate
        </h2>
        <p className="mb-4 mt-1 text-sm text-ink-soft">
          Games are billed per minute from the hourly rate. Every started minute counts.
        </p>
        <RateForm
          key={`${club.hourlyRatePaise}:${club.minBalancePaise}`}
          hourlyRatePaise={club.hourlyRatePaise}
          minBalancePaise={club.minBalancePaise}
          csrf={token}
        />
      </section>

      <section className="card-light p-5" aria-labelledby="tables-heading">
        <h2 id="tables-heading" className="font-display text-xl font-semibold tracking-tight">
          Tables
        </h2>
        <p className="mb-2 mt-1 text-sm text-ink-soft">
          Closed tables are hidden from members. A table with a game running cannot be closed.
        </p>
        <TablesManager
          tables={tables.map((table) => ({
            id: table.id,
            name: table.name,
            isActive: table.isActive,
            inUse: table.game !== null,
          }))}
          csrf={token}
        />
      </section>
    </div>
  );
}
