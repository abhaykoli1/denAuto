import Link from "next/link";
import { Wordmark } from "@/components/SnookerArt";

export default function NotFound() {
  return (
    <div className="room-table grid min-h-dvh place-items-center px-5 py-10 text-center">
      <div className="max-w-sm">
        <Wordmark />
        <p className="eyebrow mt-8 text-brass-300">Page not found</p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight">We can&apos;t find that page</h1>
        <p className="mt-2 text-chalk-dim">It does not exist, or it belongs to another account.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link href="/members" className="btn btn-brass">
            Members app
          </Link>
          <Link href="/" className="btn btn-outline-dark">
            Home
          </Link>
        </div>
      </div>
    </div>
  );
}
