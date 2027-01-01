import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Notice } from "@/components/Notice";
import { PendingButton } from "@/components/PendingButton";
import { Wordmark } from "@/components/SnookerArt";
import { csrfToken, getOwnerAuth } from "@/lib/security/auth";
import { CSRF_FIELD } from "@/lib/security/constants";
import { ownerLoginConfigured } from "@/lib/security/password";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Owner sign in" };

const ERRORS: Record<string, string> = {
  csrf: "Security check failed, so you were not signed in. Please try again. If you are using an embedded preview, open the app in its own tab.",
  invalid: "Wrong username or password.",
  rate_limited: "Too many attempts. Please wait 15 minutes and try again.",
  expired: "Your session has ended. Please sign in again.",
  not_configured: "Owner sign-in is not set up on this server yet.",
  server: "Something went wrong on our side. Please try again.",
};

export default async function OwnerLoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (await getOwnerAuth()) redirect("/owner");
  const params = await searchParams;
  const code = Array.isArray(params.e) ? params.e[0] : params.e;
  const error = code ? (ERRORS[code] ?? ERRORS.server) : null;
  const loggedOut = (Array.isArray(params.ok) ? params.ok[0] : params.ok) === "logged_out";
  const configured = ownerLoginConfigured();
  const token = await csrfToken();

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center px-5 py-10">
      <Link href="/" className="self-start rounded-lg">
        <Wordmark />
      </Link>

      <div className="card-light rise mt-6 p-6">
        <p className="eyebrow text-felt-600">Owner</p>
        <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight">Sign in to the dashboard</h1>
        <p className="mt-1 text-sm text-ink-soft">Live tables, members, revenue, bills and activity.</p>

        <div className="mt-5 space-y-4">
          {error && (
            <Notice tone="error" theme="light">
              {error}
            </Notice>
          )}
          {loggedOut && !error && (
            <Notice tone="success" theme="light">
              You have been signed out.
            </Notice>
          )}
          {!configured && (
            <Notice tone="warn" theme="light">
              Owner sign-in is switched off until <code className="font-mono text-xs">OWNER_USERNAME</code> and{" "}
              <code className="font-mono text-xs">OWNER_PASSWORD_HASH</code> (or{" "}
              <code className="font-mono text-xs">OWNER_PASSWORD</code>) are set in the server environment. See the
              README.
            </Notice>
          )}

          <form method="post" action="/api/owner/auth/login" className="space-y-4">
            <input type="hidden" name={CSRF_FIELD} value={token} />
            <div>
              <label htmlFor="username" className="label-light">
                Username
              </label>
              <input
                id="username"
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
                maxLength={80}
                className="field-light"
              />
            </div>
            <div>
              <label htmlFor="password" className="label-light">
                Password
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                maxLength={200}
                className="field-light"
              />
            </div>
            <PendingButton className="btn btn-felt w-full" pendingLabel="Signing in…" disabled={!configured}>
              Sign in
            </PendingButton>
          </form>
        </div>
      </div>

      <p className="mt-5 text-center text-sm text-ink-soft">
        Here to play?{" "}
        <Link href="/members" className="font-semibold text-felt-600 underline-offset-4 hover:underline">
          Go to the members app
        </Link>
      </p>
    </main>
  );
}
