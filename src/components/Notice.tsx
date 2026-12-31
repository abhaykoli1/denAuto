import type { ReactNode } from "react";

type Tone = "error" | "success" | "warn" | "info";

const DARK: Record<Tone, string> = {
  error: "border-cue-400/40 bg-cue-600/20 text-cue-300",
  success: "border-felt-300/35 bg-felt-500/20 text-felt-100",
  warn: "border-brass-400/40 bg-brass-500/15 text-brass-200",
  info: "border-white/15 bg-white/5 text-chalk",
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
