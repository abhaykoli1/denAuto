import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/Icon";
import { TableHero, Wordmark } from "@/components/SnookerArt";
import { CSRF_FIELD } from "@/lib/security/constants";

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Messages for the `?e=` codes that form handlers redirect back with. Never echo raw query text. */
const ERRORS: Record<string, string> = {
  csrf: "Security check failed, so nothing was changed. Please try again. If you are using an embedded preview, open the app in its own tab.",
  invalid: "Wrong mobile number or password.",
  rate_limited: "Too many attempts. Please wait 15 minutes and try again.",
  bad_name: "Please enter your name (2 to 60 characters).",
  bad_phone: "Please enter a valid 10-digit mobile number.",
  bad_password: "Your password must be at least 8 characters.",
  password_mismatch: "The two passwords do not match.",
  phone_taken: "That mobile number is already registered. Log in instead.",
  low_credit: "You do not have enough credit to start a game.",
  table_busy: "That table was just taken. Please pick another one.",
  table_unavailable: "That table is not available right now.",
  member_busy: "You already have a game running.",
  invalid_players: "That player count is not allowed on this table.",
  no_game: "You have no game running.",
  empty_order: "Pick at least one cafe item first.",
  invalid_item: "Some cafe items could not be read. Please try again.",
  item_unavailable: "One of those cafe items is no longer available.",
  registration_closed: "Registration is closed for this tournament.",
  tournament_full: "This tournament is full.",
  not_found: "That was not found.",
  not_registered: "You are not registered for this tournament.",
  wrong_password: "Your current password is not right.",
  server: "Something went wrong on our side. Please try again.",
};

const NOTICES: Record<string, string> = {
  welcome: "Your account is ready. Pay the owner to add credit, then pick a table.",
  logged_out: "You have been logged out.",
  password_changed: "Your password has been changed. Other devices have been logged out.",
  order_placed: "Cafe order placed. Watch its status below.",
  registered: "You are in. Good luck in the tournament!",
  withdrawn: "You withdrew. Any entry fee was refunded to your credit.",
};

export function errorMessage(code: string | undefined): string | null {
  if (!code) return null;
  return ERRORS[code] ?? ERRORS.server;
}

export function noticeMessage(code: string | undefined): string | null {
  return code ? (NOTICES[code] ?? null) : null;
}

/** Layout for the login and registration screens. */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pb-10 pt-6">
      <Link href="/" className="self-center rounded-lg">
        <Wordmark imgClassName="h-10" />
      </Link>
      <TableHero className="rise mt-6 w-full drop-shadow-[0_22px_28px_rgba(232,35,42,0.35)]" />
      <div className="rise rise-2 mt-7">
        <h1 className="font-display text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 text-pretty text-coffee-500">{subtitle}</p>
      </div>
      <div className="rise rise-3 mt-5 space-y-4">{children}</div>
      <div className="mt-6 text-center text-sm text-coffee-500">{footer}</div>
    </main>
  );
}

function NavItem({ href, icon, label, active }: { href: string; icon: IconName; label: string; active: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-full text-[0.65rem] font-semibold transition-colors duration-200 ${
        active ? "text-brand-600" : "text-coffee-500 hover:text-coffee-900"
      }`}
    >
      <span
        className={`flex h-7 w-11 items-center justify-center rounded-full transition-colors duration-200 ${
          active ? "bg-brand-500/15 text-brand-500 shadow-[inset_0_1px_0_rgba(246,223,164,0.18)]" : ""
        }`}
      >
        <Icon name={icon} className="h-5 w-5" />
      </span>
      {label}
    </Link>
  );
}

/** Signed-in frame: greeting, log out, and the bottom navigation. */
export function MemberShell({
  name,
  csrf,
  active,
  children,
}: {
  name: string;
  csrf: string;
  active: "tables" | "cafe" | "tournaments" | "history" | "account";
  children: ReactNode;
}) {
  const firstName = name.split(" ")[0];
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col">
      <header className="sticky top-0 z-30 border-b border-coffee-900/5 bg-cream-50/80 backdrop-blur-xl">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-5 pb-3 pt-4">
          <span aria-hidden />
          <div className="flex min-w-0 flex-col items-center text-center">
            <Wordmark imgClassName="h-10" />
            <p className="mt-0.5 truncate text-sm text-coffee-500">
              Hi, <span className="font-display text-base font-semibold text-coffee-900">{firstName}</span>
            </p>
          </div>
          <form method="post" action="/api/members/auth/logout" className="justify-self-end">
            <input type="hidden" name={CSRF_FIELD} value={csrf} />
            <button type="submit" className="btn btn-outline-dark btn-sm !min-h-10 !rounded-full !px-3" aria-label="Log out">
              <Icon name="logout" className="h-4 w-4" />
            </button>
          </form>
        </div>
      </header>

      <main className="flex-1 space-y-4 px-5 pb-36 pt-5">{children}</main>

      <nav
        aria-label="Members"
        className="fixed inset-x-0 bottom-0 z-20 px-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]"
      >
        <div className="mx-auto grid max-w-md grid-cols-5 gap-1 rounded-[1.75rem] border border-white/10 bg-[#17171a]/90 p-1.5 shadow-[0_18px_40px_-16px_rgba(0,0,0,0.85)] backdrop-blur-xl">
          <NavItem href="/members" icon="tables" label="Tables" active={active === "tables"} />
          <NavItem href="/members/cafe" icon="cup" label="Cafe" active={active === "cafe"} />
          <NavItem href="/members/tournaments" icon="trophy" label="Tourney" active={active === "tournaments"} />
          <NavItem href="/members/history" icon="receipt" label="Bills" active={active === "history"} />
          <NavItem href="/members/account" icon="user" label="Account" active={active === "account"} />
        </div>
      </nav>
    </div>
  );
}
