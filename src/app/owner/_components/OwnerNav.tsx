"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/Icon";

const ITEMS: Array<{ href: string; label: string; icon: IconName }> = [
  { href: "/owner", label: "Live", icon: "tables" },
  { href: "/owner/members", label: "Members", icon: "users" },
  { href: "/owner/cafe", label: "Cafe", icon: "cup" },
  { href: "/owner/tournaments", label: "Tournaments", icon: "trophy" },
  { href: "/owner/bills", label: "Bills", icon: "receipt" },
  { href: "/owner/logs", label: "Activity", icon: "activity" },
  { href: "/owner/settings", label: "Settings", icon: "settings" },
];

/** Top bar links on wide screens, a thumb-reach tab bar on phones. */
export function OwnerNav({ variant }: { variant: "top" | "bottom" }) {
  const pathname = usePathname();
  const isActive = (href: string) => (href === "/owner" ? pathname === "/owner" : pathname.startsWith(href));

  if (variant === "top") {
    return (
      <nav aria-label="Dashboard" className="hidden items-center gap-1 md:flex">
        {ITEMS.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            aria-current={isActive(item.href) ? "page" : undefined}
            className={`rounded-full px-3.5 py-2 text-sm font-semibold transition ${
              isActive(item.href) ? "bg-chalk text-felt-900" : "text-chalk/75 hover:bg-white/10 hover:text-chalk"
            }`}
          >
            {item.label}
          </Link>
        ))}
      </nav>
    );
  }

  return (
    <nav
      aria-label="Dashboard"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-paper-line bg-paper-raised/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
    >
      <div className="mx-auto grid max-w-lg grid-cols-5">
        {ITEMS.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            aria-current={isActive(item.href) ? "page" : undefined}
            className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[0.68rem] font-semibold transition ${
              isActive(item.href) ? "text-felt-600" : "text-ink-soft hover:text-ink"
            }`}
          >
            <Icon name={item.icon} className="h-5 w-5" />
            {item.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
