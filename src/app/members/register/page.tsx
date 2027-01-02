import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Notice } from "@/components/Notice";
import { PendingButton } from "@/components/PendingButton";
import { csrfToken, getMemberAuth } from "@/lib/security/auth";
import { CSRF_FIELD } from "@/lib/security/constants";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/validation";
import { AuthShell, errorMessage, one, type SearchParams } from "../_ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Create account" };

export default async function MemberRegisterPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const rawNext = one(params.next);
  const next = rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : null;
  if (await getMemberAuth()) redirect(next ?? "/members");
  const error = errorMessage(one(params.e));
  const token = await csrfToken();

  return (
    <AuthShell
      title="Join the club"
      subtitle="Create your account, then pay the owner to add credit."
      footer={
        <>
          Already a member?{" "}
          <Link href={next ? `/members/login?next=${encodeURIComponent(next)}` : "/members/login"} className="font-semibold text-brand-500 underline-offset-4 hover:underline">
            Log in
          </Link>
        </>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}

      <form method="post" action="/api/members/auth/register" className="space-y-4">
        <input type="hidden" name={CSRF_FIELD} value={token} />
        {next && <input type="hidden" name="next" value={next} />}
        <div>
          <label htmlFor="name" className="label-dark">
            Your name
          </label>
          <input
            id="name"
            name="name"
            type="text"
            autoComplete="name"
            required
            minLength={2}
            maxLength={60}
            defaultValue={(one(params.name) ?? "").slice(0, 60)}
            className="field-dark"
          />
        </div>
        <div>
          <label htmlFor="phone" className="label-dark">
            Mobile number
          </label>
          <input
            id="phone"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            required
            maxLength={20}
            placeholder="98765 43210"
            defaultValue={(one(params.phone) ?? "").slice(0, 20)}
            aria-describedby="phone-hint"
            className="field-dark"
          />
          <p id="phone-hint" className="mt-1.5 text-xs text-coffee-500">
            10 digits. You will log in with this number.
          </p>
        </div>
        <div>
          <label htmlFor="password" className="label-dark">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            maxLength={PASSWORD_MAX_LENGTH}
            aria-describedby="password-hint"
            className="field-dark"
          />
          <p id="password-hint" className="mt-1.5 text-xs text-coffee-500">
            At least {PASSWORD_MIN_LENGTH} characters.
          </p>
        </div>
        <div>
          <label htmlFor="confirm" className="label-dark">
            Password again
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
        <PendingButton className="btn btn-brass w-full" pendingLabel="Creating account…">
          Create account
        </PendingButton>
      </form>
    </AuthShell>
  );
}
