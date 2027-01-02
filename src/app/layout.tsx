import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/fraunces";
import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";
import { CLUB_NAME } from "@/lib/config";

export const metadata: Metadata = {
  title: { default: CLUB_NAME, template: `%s · ${CLUB_NAME}` },
  description: "Self-service table billing: prepaid credit, server-side timers and automatic bills.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#000000",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
