import type { ReactNode } from "react";

type Tone = "error" | "success" | "warn" | "info";

const DARK: Record<Tone, string> = {
  error: "border-cue-500/30 bg-cue-500/10 text-cue-700",
  success: "border-emerald-600/25 bg-emerald-500/10 text-emerald-800",
  warn: "border-brand-500/30 bg-brand-50 text-brand-700",
  info: "border-coffee-900/10 bg-white text-coffee-900",
};

const LIGHT: Record<Tone, string> = {
  error: "border-cue-500/30 bg-cue-500/10 text-cue-700",
  success: "border-felt-500/30 bg-felt-500/10 text-felt-700",
  warn: "border-brass-500/40 bg-brass-300/25 text-brass-700",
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
