import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { formatDate, formatPhone } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import { csrfToken, requireOwner } from "@/lib/security/auth";
import { listMembersForOwner, parsePage } from "@/lib/services/reports";
import { MemberActions } from "../../_components/MemberActions";
import { Pager } from "../../_components/Pager";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Members" };

export default async function OwnerMembersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireOwner();
  const params = await searchParams;
  const query = ((Array.isArray(params.q) ? params.q[0] : params.q) ?? "").trim().slice(0, 60);
  const page = parsePage(params.page);
  const [list, token] = await Promise.all([listMembersForOwner({ query, page }), csrfToken(auth.csrfBinding)]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Members</h1>
          <p className="mt-1 text-sm text-ink-soft">Take the payment, then add it here as credit.</p>
        </div>
        <form method="get" action="/owner/members" role="search" className="flex w-full gap-2 sm:w-auto">
          <label htmlFor="member-search" className="sr-only">
            Search by name or mobile number
          </label>
          <input
            id="member-search"
            name="q"
            type="search"
            defaultValue={query}
            placeholder="Name or mobile number"
            className="field-light min-w-0 flex-1 sm:w-64"
          />
          <button type="submit" className="btn btn-outline-light" aria-label="Search">
            <Icon name="search" className="h-5 w-5" />
          </button>
        </form>
      </div>

      {list.rows.length === 0 ? (
        <div className="card-light p-8 text-center">
          {query ? (
            <>
              <p className="font-semibold">No member matches “{query}”.</p>
              <p className="mt-1 text-sm text-ink-soft">Check the spelling or search by mobile number.</p>
              <Link href="/owner/members" className="btn btn-outline-light btn-sm mt-4">
                Show all members
              </Link>
            </>
          ) : (
            <>
              <p className="font-semibold">No members yet.</p>
              <p className="mt-1 text-sm text-ink-soft">
                Members register themselves in the members app. They appear here as soon as they sign up.
              </p>
              <Link href="/members/register" className="btn btn-outline-light btn-sm mt-4">
                Open the registration page
              </Link>
            </>
          )}
        </div>
      ) : (
        <ul className="card-light divide-y divide-paper-line">
          {list.rows.map((member) => (
            <li key={member.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3.5">
              <div className="min-w-0 flex-1 basis-48">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
                  <span className="truncate">{member.name}</span>
                  {member.playingOn && (
                    <span className="eyebrow inline-flex items-center gap-1.5 rounded-full bg-cue-500/10 px-2 py-0.5 text-cue-700">
                      <span className="live-dot" aria-hidden />
                      {member.playingOn}
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-sm text-ink-soft">
                  {formatPhone(member.phone)} · joined {formatDate(member.createdAt)}
                </p>
              </div>
              <div className="flex flex-1 basis-64 items-center justify-between gap-4 sm:flex-none sm:basis-auto sm:justify-end">
                <p className="font-display text-xl font-semibold tracking-tight">
                  <span className="sr-only">Credit </span>
                  {formatPaise(member.creditPaise)}
                </p>
                <MemberActions
                  member={{ id: member.id, name: member.name, phone: formatPhone(member.phone), creditPaise: member.creditPaise }}
                  csrf={token}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      <Pager
        page={list.page}
        hasNext={list.hasNext}
        hrefFor={(target) => `/owner/members?page=${target}${query ? `&q=${encodeURIComponent(query)}` : ""}`}
      />
    </div>
  );
}
