import type { ReactNode } from "react";

type Tone = "error" | "success" | "warn" | "info";

const DARK: Record<Tone, string> = {
  error: "border-red-500/35 bg-red-500/10 text-red-300",
  success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  warn: "border-amber-500/35 bg-amber-500/10 text-amber-200",
  info: "border-white/10 bg-white/5 text-coffee-700",
};

const LIGHT: Record<Tone, string> = {
  error: "border-red-500/35 bg-red-500/10 text-red-300",
  success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  warn: "border-amber-500/35 bg-amber-500/10 text-amber-200",
  info: "border-paper-line bg-paper-sunk text-ink",
};

/** Inline message. Errors are announced to screen readers immediately. */
export function Notice({
  tone,
  theme = "dark",
  children,
  className = "",
}: {
  tone: Tone;
  theme?: "dark" | "light";
  children: ReactNode;
  className?: string;
}) {
  const palette = theme === "dark" ? DARK : LIGHT;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`rounded-xl border px-4 py-3 text-sm leading-relaxed ${palette[tone]} ${className}`}
    >
      {children}
    </div>
  );
}
