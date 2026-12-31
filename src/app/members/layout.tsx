import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Members",
};

/** The members app: server-rendered pages and plain HTML forms, built for phones. */
export default function MembersLayout({ children }: { children: ReactNode }) {
  return <div className="room-table min-h-dvh">{children}</div>;
}
