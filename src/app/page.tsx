import Link from "next/link";
import { Icon } from "@/components/Icon";
import { TableHero, Wordmark } from "@/components/SnookerArt";
import { formatPaiseShort } from "@/lib/money";
import { getSettings } from "@/lib/services/settings";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const club = await getSettings();

  return (
    <div className="room-table min-h-dvh">
      <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col justify-center px-5 py-10 sm:py-16">
        <Wordmark className="rise self-center" imgClassName="h-16 sm:h-20" />
        <h1 className="rise rise-2 mt-5 font-display text-[clamp(2.25rem,8vw,3.75rem)] font-semibold leading-[1.02] tracking-tight">
          Pick a table. Press start. <span className="block text-brand-500">Light on, pay by the minute.</span>
        </h1>
        <p className="rise rise-2 mt-4 max-w-xl text-base leading-relaxed text-coffee-500 sm:text-lg">
          Members play from prepaid credit. Starting switches the table light on; stopping switches it off. The timer
          runs on the server, the bill is worked out per minute when the game stops — cafe orders and tournaments
          included.
        </p>

        <TableHero className="rise rise-3 mt-8 w-full drop-shadow-[0_28px_38px_rgba(232,35,42,0.35)]" />

        <div className="rise rise-4 mt-8 grid gap-3 sm:grid-cols-2">
          <Link
            href="/members"
            className="card-dark group flex items-center justify-between gap-4 p-5 transition hover:border-brand-500/50"
          >
            <span>
              <span className="eyebrow text-brand-500">Members</span>
              <span className="mt-1 block font-display text-2xl font-semibold">Start a game</span>
              <span className="mt-1 block text-sm text-coffee-500">Log in, check your credit, pick a free table — light comes on.</span>
            </span>
            <Icon name="chevron-right" className="h-6 w-6 flex-none text-brand-500 transition group-hover:translate-x-1" />
          </Link>
          <Link
            href="/owner"
            className="card-dark group flex items-center justify-between gap-4 p-5 transition hover:border-brand-500/50"
          >
            <span>
              <span className="eyebrow text-brand-500">Owner</span>
              <span className="mt-1 block font-display text-2xl font-semibold">Open the dashboard</span>
              <span className="mt-1 block text-sm text-coffee-500">Live tables &amp; lights, cafe, tournaments, revenue and bills.</span>
            </span>
            <Icon name="chevron-right" className="h-6 w-6 flex-none text-brand-500 transition group-hover:translate-x-1" />
          </Link>
        </div>

        <p className="mt-6 text-sm text-coffee-500">
          {formatPaiseShort(club.ratePerMinPaise)}/min for {club.basePlayers} players
          {club.extraPlayerChargeEnabled ? ` · +${formatPaiseShort(club.extraPlayerRatePerMinPaise)}/min per extra player` : ""} ·
          billed per started minute · minimum balance {formatPaiseShort(club.minBalancePaise)} to start
        </p>
      </main>
    </div>
  );
}
