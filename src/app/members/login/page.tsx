import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Notice } from "@/components/Notice";
import { PendingButton } from "@/components/PendingButton";
import { csrfToken, getMemberAuth } from "@/lib/security/auth";
import { CSRF_FIELD } from "@/lib/security/constants";
import { AuthShell, errorMessage, noticeMessage, one, type SearchParams } from "../_ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Log in" };

export default async function MemberLoginPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const rawNext = one(params.next);
  const next = rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : null;
  if (await getMemberAuth()) redirect(next ?? "/members");
  const error = errorMessage(one(params.e));
  const notice = noticeMessage(one(params.ok));
  const token = await csrfToken();

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Log in to see your credit and start a table."
      footer={
        <>
          New to the club?{" "}
          <Link href={next ? `/members/register?next=${encodeURIComponent(next)}` : "/members/register"} className="font-semibold text-brand-500 underline-offset-4 hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}

      <form method="post" action="/api/members/auth/login" className="space-y-4">
        <input type="hidden" name={CSRF_FIELD} value={token} />
        {next && <input type="hidden" name="next" value={next} />}
        <div>
          <label htmlFor="phone" className="label-dark">
            Mobile number
          </label>
          <input
            id="phone"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="username"
            required
            maxLength={20}
            placeholder="98765 43210"
            className="field-dark"
          />
        </div>
        <div>
          <label htmlFor="password" className="label-dark">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            maxLength={128}
            className="field-dark"
          />
        </div>
        <PendingButton className="btn btn-brass w-full" pendingLabel="Logging in…">
          Log in
        </PendingButton>
      </form>
      <p className="text-center text-xs text-coffee-500">
        Forgot your password? Ask the owner — they can give you a temporary one.
      </p>
    </AuthShell>
  );
}
