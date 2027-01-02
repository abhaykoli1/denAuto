import Image from "next/image";
import type { ReactNode } from "react";
import { CLUB_NAME } from "@/lib/config";
import logoImg from "../../public/logo.png";

/** Club logo (red on black) used across both apps and the landing page. */
export function Wordmark({
  className = "",
  imgClassName = "h-9",
}: {
  className?: string;
  imgClassName?: string;
}) {
  return (
    <span className={`inline-flex flex-none items-center ${className}`}>
      <Image src={logoImg} alt={CLUB_NAME} className={`w-auto flex-none ${imgClassName}`} priority />
    </span>
  );
}

const POCKETS = ["tl", "tm", "tr", "bl", "bm", "br"] as const;

/** A small snooker table seen from above; children sit on the cloth. */
export function MiniTable({
  children,
  look = "lit",
  fill = false,
  className = "",
}: {
  children: ReactNode;
  /** lit = bright cloth, dim = lights off, closed = out of service */
  look?: "lit" | "dim" | "closed";
  /** Stretch to the height of the surrounding flex column. */
  fill?: boolean;
  className?: string;
}) {
  return (
    <div className={`table-frame ${fill ? "table-frame--fill" : ""} ${className}`}>
      <div className={`table-felt ${look === "lit" ? "" : `table-felt--${look}`}`}>{children}</div>
      {POCKETS.map((position) => (
        <span key={position} className={`pocket pocket--${position}`} aria-hidden />
      ))}
    </div>
  );
}

function Ball({ cx, cy, fill }: { cx: number; cy: number; fill: string }) {
  return (
    <g>
      <circle cx={cx} cy={cy + 1.4} r={5.2} fill="#000" opacity={0.28} />
      <circle cx={cx} cy={cy} r={5.2} fill={fill} />
      <circle cx={cx - 1.6} cy={cy - 1.8} r={1.5} fill="#fff" opacity={0.6} />
    </g>
  );
}

/** Full table set up for a frame — the illustration on the landing and login screens. */
export function TableHero({ className = "" }: { className?: string }) {
  const reds: Array<{ cx: number; cy: number }> = [];
  for (let row = 0; row < 5; row++) {
    for (let i = 0; i <= row; i++) {
      reds.push({ cx: 297 + row * 9.2, cy: 107 + (i - row / 2) * 10.6 });
    }
  }
  const pockets: Array<[number, number]> = [
    [20, 20],
    [200, 15],
    [380, 20],
    [20, 194],
    [200, 199],
    [380, 194],
  ];

  return (
    <svg viewBox="0 0 400 214" role="img" aria-label="A snooker table set up for a frame, seen from above" className={className}>
      <defs>
        <linearGradient id="hero-rail" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#33333a" />
          <stop offset="0.5" stopColor="#17171a" />
          <stop offset="1" stopColor="#0a0a0c" />
        </linearGradient>
        <radialGradient id="hero-felt" cx="50%" cy="30%" r="80%">
          <stop offset="0" stopColor="#3d3d44" />
          <stop offset="0.55" stopColor="#202024" />
          <stop offset="1" stopColor="#121214" />
        </radialGradient>
      </defs>
      <rect width="400" height="214" rx="22" fill="url(#hero-rail)" />
      <rect x="4.5" y="4.5" width="391" height="205" rx="18" fill="none" stroke="#fff" strokeOpacity="0.14" />
      <rect x="16" y="16" width="368" height="182" rx="7" fill="url(#hero-felt)" />
      <rect x="16" y="16" width="368" height="182" rx="7" fill="none" stroke="#000000" strokeOpacity="0.55" strokeWidth="3" />
      <line x1="92" y1="18" x2="92" y2="196" stroke="#fff" strokeOpacity="0.3" />
      <path d="M92 77 A30 30 0 0 0 92 137" fill="none" stroke="#fff" strokeOpacity="0.3" />
      {pockets.map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={9} fill="#030504" />
      ))}
      <Ball cx={92} cy={77} fill="#12824f" />
      <Ball cx={92} cy={107} fill="#8a5a33" />
      <Ball cx={92} cy={137} fill="#f2c230" />
      <Ball cx={200} cy={107} fill="#2f6fdf" />
      <Ball cx={285.5} cy={107} fill="#f39ab8" />
      {reds.map(({ cx, cy }) => (
        <Ball key={`${cx}-${cy}`} cx={cx} cy={cy} fill="#d63b33" />
      ))}
      <Ball cx={356} cy={107} fill="#161616" />
      <Ball cx={68} cy={121} fill="#f8f5ec" />
    </svg>
  );
}
