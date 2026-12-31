"use client";

/** Shown when a page fails to load (for example the database is briefly unreachable). */
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="room-table grid min-h-dvh place-items-center px-5 py-10 text-center">
      <div className="max-w-sm" role="alert">
        <p className="eyebrow text-brass-300">Something went wrong</p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight">This page could not be loaded</h1>
        <p className="mt-2 text-chalk-dim">
          Your credit and any running game are kept safely on the server. Please try again in a moment.
        </p>
        <button type="button" className="btn btn-brass mt-6" onClick={() => reset()}>
          Try again
        </button>
      </div>
    </div>
  );
}
