import type { ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { Wordmark } from "@/components/SnookerArt";
import { csrfToken, requireOwner } from "@/lib/security/auth";
import { CSRF_FIELD } from "@/lib/security/constants";
import { OwnerNav } from "../_components/OwnerNav";

export const dynamic = "force-dynamic";

/** Frame for the signed-in owner. Every page below also checks the session itself. */
export default async function OwnerPanelLayout({ children }: { children: ReactNode }) {
  const auth = await requireOwner();
  const token = await csrfToken(auth.csrfBinding);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-black/30 bg-felt-900 text-chalk shadow-[0_8px_24px_-16px_rgba(0,0,0,0.6)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <Wordmark className="truncate" />
            <span className="eyebrow flex-none rounded-full border border-brass-400/50 px-2 py-0.5 text-brass-300">
              Owner
            </span>
          </div>
          <OwnerNav variant="top" />
          <form method="post" action="/api/owner/auth/logout" className="flex-none">
            <input type="hidden" name={CSRF_FIELD} value={token} />
            <button type="submit" className="btn btn-outline-dark btn-sm" aria-label="Sign out">
              <Icon name="logout" className="h-4 w-4" />
              <span className="hidden min-[360px]:inline">Sign out</span>
            </button>
          </form>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-28 pt-6 sm:px-6 md:pb-14">{children}</main>
      <OwnerNav variant="bottom" />
    </div>
  );
}
