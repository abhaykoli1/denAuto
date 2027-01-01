import type { Metadata } from "next";
import { Notice } from "@/components/Notice";
import { PendingButton } from "@/components/PendingButton";
import { formatPhone } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import { csrfToken, requireMember } from "@/lib/security/auth";
import { CSRF_FIELD } from "@/lib/security/constants";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/validation";
import { MemberShell, errorMessage, noticeMessage, one, type SearchParams } from "../_ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Account" };

export default async function MemberAccountPage({ searchParams }: { searchParams: SearchParams }) {
  const auth = await requireMember();
  const params = await searchParams;
  const error = errorMessage(one(params.e));
  const notice = noticeMessage(one(params.ok));
  const token = await csrfToken(auth.csrfBinding);

  return (
    <MemberShell name={auth.member.name} csrf={token} active="account">
      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}

      <section className="card-dark rise p-5" aria-label="Your account">
        <p className="eyebrow text-coffee-500">Your account</p>
        <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight">{auth.member.name}</h1>
        <p className="mt-1 text-sm text-coffee-500 tabular-nums">
          {formatPhone(auth.member.phone)} · credit{" "}
          <span className="num font-semibold text-brand-500">{formatPaise(auth.member.creditPaise)}</span>
        </p>
      </section>

      <section className="card-dark rise rise-2 p-5" aria-labelledby="password-heading">
        <h2 id="password-heading" className="font-display text-xl font-semibold">
          Change password
        </h2>
        <p className="mt-1 text-sm text-coffee-500">
          If the owner gave you a temporary password, replace it here. Your other devices will be logged out.
        </p>

        <form method="post" action="/api/members/auth/password" className="mt-4 space-y-4">
          <input type="hidden" name={CSRF_FIELD} value={token} />
          <div>
            <label htmlFor="current" className="label-dark">
              Current password
            </label>
            <input
              id="current"
              name="current"
              type="password"
              autoComplete="current-password"
              required
              maxLength={200}
              className="field-dark"
            />
          </div>
          <div>
            <label htmlFor="password" className="label-dark">
              New password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              aria-describedby="new-password-hint"
              className="field-dark"
            />
            <p id="new-password-hint" className="mt-1.5 text-xs text-coffee-500">
              At least {PASSWORD_MIN_LENGTH} characters.
            </p>
          </div>
          <div>
            <label htmlFor="confirm" className="label-dark">
              New password again
            </label>
            <input
              id="confirm"
              name="confirm"
              type="password"
              autoComplete="new-password"
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              className="field-dark"
            />
          </div>
          <PendingButton className="btn btn-brass w-full" pendingLabel="Saving…">
            Change password
          </PendingButton>
        </form>
      </section>
    </MemberShell>
  );
}
