import type { ReactNode } from "react";

export type IconName =
  | "tables"
  | "users"
  | "user"
  | "receipt"
  | "activity"
  | "settings"
  | "logout"
  | "plus"
  | "minus"
  | "search"
  | "clock"
  | "wallet"
  | "key"
  | "chevron-right"
  | "chevron-left"
  | "check"
  | "x"
  | "cup"
  | "trophy"
  | "bulb"
  | "gamepad"
  | "chess"
  | "target";

const PATHS: Record<IconName, ReactNode> = {
  tables: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2.5" />
      <path d="M8 6v12" />
      <circle cx="14.5" cy="12" r="1.3" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5" />
      <path d="M16 5.2a3.2 3.2 0 0 1 0 5.6M18 14.9c1.6.7 2.6 2.3 3 4.6" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.7-3.6 3.4-5.5 7-5.5s6.3 1.9 7 5.5" />
    </>
  ),
  receipt: (
    <>
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
      <path d="M9 8h6M9 12h6" />
    </>
  ),
  activity: (
    <>
      <path d="M8 6h12M8 12h12M8 18h12" />
      <path d="M4 6h.01M4 12h.01M4 18h.01" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </>
  ),
  logout: (
    <>
      <path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4" />
      <path d="M15 8l4 4-4 4M19 12H9" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4 4" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  wallet: (
    <>
      <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3" />
      <rect x="4" y="8" width="16" height="11" rx="2.5" />
      <path d="M16 13.500h.01" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="3.5" />
      <path d="M10.5 12.500L19 4M15.5 7.500l2.5 2.5" />
    </>
  ),
  "chevron-right": <path d="M9 6l6 6-6 6" />,
  "chevron-left": <path d="M15 6l-6 6 6 6" />,
  check: <path d="M5 12.500l4.5 4.500L19 7.5" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  minus: <path d="M5 12h14" />,
  cup: (
    <>
      <path d="M5 9h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z" />
      <path d="M16 10.5h1.7a2.8 2.8 0 0 1 0 5.6H16M8 3.5c0 1 .9 1 .9 2M12 3.5c0 1 .9 1 .9 2" />
    </>
  ),
  trophy: (
    <>
      <path d="M8 4h8v5a4 4 0 0 1-8 0z" />
      <path d="M8 5H5.5a2.5 2.5 0 0 0 2.7 4.4M16 5h2.5a2.5 2.5 0 0 1-2.7 4.4M12 13v3M8.5 20h7M10 16h4l.6 4H9.4z" />
    </>
  ),
  bulb: (
    <>
      <path d="M9.5 18h5M10.5 21h3" />
      <path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1.1 1.2 1.1 2.2h5c0-1 .5-1.7 1.1-2.2A6 6 0 0 0 12 3z" />
    </>
  ),
  gamepad: (
    <>
      <rect x="2.5" y="7.5" width="19" height="10" rx="5" />
      <path d="M8 11v3M6.5 12.5h3" />
      <path d="M15.5 11.500h.01M18 14.500h.01" />
    </>
  ),
  chess: (
    <>
      <path d="M12 3a2.6 2.6 0 0 1 2.6 2.6c0 1.5-1.2 2.4-1.8 3.4h-1.6c-.6-1-1.8-1.9-1.8-3.4A2.6 2.6 0 0 1 12 3z" />
      <path d="M9.8 10.5h4.4l.7 3.5H9.1zM8 18.5h8M9.3 14h5.4l.8 4.5H8.5z" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    </>
  ),
};

export function Icon({ name, className = "h-5 w-5" }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      {PATHS[name]}
    </svg>
  );
}

/** Icon for a game type name (Pool, Snooker, PlayStation, Chess…); falls back to a table. */
export function gameIconFor(gameName: string | null | undefined): IconName {
  const name = (gameName ?? "").toLowerCase();
  if (name.includes("playstation") || name.includes("ps5") || name.includes("console") || name.includes("xbox") || name.includes("gamepad")) return "gamepad";
  if (name.includes("chess")) return "chess";
  if (name.includes("pool")) return "target";
  return "tables";
}
