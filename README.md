# Snooker Club — automated table billing

A self-service billing system for a snooker club that runs without staff.
Members keep prepaid credit, pick a free table and press **Start**; the timer
runs on the server; **Stop** works out the bill per minute, deducts it and
saves it. If the credit runs out, the server ends the game by itself.

- **Members app** — `/members` (phone-first, server-rendered pages and plain HTML forms)
- **Owner dashboard** — `/owner` (live tables, members, revenue, bills, activity, settings)

## Stack

| Requested | Built with | Why |
| --- | --- | --- |
| Next.js frontend | Next.js 16 (App Router) | as requested |
| Python FastAPI backend | Next.js route handlers + a TypeScript service layer (`src/lib/services`) | the hosting environment runs one Next.js process |
| MongoDB | PostgreSQL via Drizzle ORM | the hosting environment provides PostgreSQL |
| Jinja templates at `/members` | Server-rendered React pages + plain `<form method="post">` at `/members` | same model: HTML rendered on the server, forms posted back. Every action works without JavaScript; a small script only makes the timer tick and refreshes balances |

The design maps one-to-one: the five collections are five tables
(`members`, `tables`, `sessions`, `transactions`, `logs`), and MongoDB's
partial unique indexes are PostgreSQL partial unique indexes.

## Setup

Requirements: Node.js 20+ and PostgreSQL 14+.

```bash
npm install
cp .env.example .env            # then fill it in (see below)
npx drizzle-kit push            # creates the tables (URL comes from drizzle.config.json)
npm run build && npm start      # production   — or: npm run dev
```

Fill in `.env`:

1. `DATABASE_URL` — your PostgreSQL URL (put the same URL in `drizzle.config.json`).
2. `SESSION_SECRET` — `openssl rand -hex 32`.
3. `OWNER_USERNAME` and `OWNER_PASSWORD_HASH` — create the hash with
   `node scripts/hash-password.mjs "your long owner password"`.
4. Keep `ALLOW_EMBEDDING=false` in production.

On first start the app creates six tables ("Table 1" … "Table 6"), an hourly
rate of ₹200 and a minimum balance of ₹50. Change all of it under
**Owner → Settings**.

Before using version control, add `.env` to `.gitignore`.

### First run, end to end

1. Open `/members/register` and create a member.
2. Open `/owner`, sign in, go to **Members → Add credit**.
3. Back in the members app: pick a table, press **Start**, later **Stop**.
4. The bill appears for the member and under **Owner → Bills**.

## Billing rules

All money is integer **paise** — in the database, in the code and over the API.
Rupee text is parsed and printed only in `src/lib/money.ts`, never through
floating point.

- Billed **per minute**; every started minute counts; minimum one minute.
- Price of *N* minutes = *N* × hourly rate ÷ 60, rounded half-up to a whole
  paisa — so 60 minutes cost exactly the hourly rate.
- The hourly rate is **locked when the game starts**; changing the rate only
  affects later games.
- To start, a member needs the **minimum balance** (and at least one minute's worth).
- A bill can **never exceed the credit**. The last affordable minute fixes the
  exact moment the game must end; bills are clamped to that moment.

The rules live in `src/lib/billing.ts` (pure functions).

### Auto-stop without a browser

`src/instrumentation.ts` starts a background job when the server boots
(`src/lib/jobs.ts`). Every 5 seconds it ends games whose credit has run out.
Each game is closed at its exact run-out time, not at the time the job
noticed, so a server restart or outage never over-charges. Pages also settle
overdue games before showing data.

On serverless hosts (no long-running process) set `CRON_SECRET` and let a
scheduler call `POST /api/cron/sweep` with `Authorization: Bearer <secret>`.

### Never charged twice

Stopping a game (`settleGame` in `src/lib/services/games.ts`) runs in one
database transaction: lock the member row, lock the game row, re-check that it
is still running, then write the bill, the new balance and the ledger entry
together. Any second Stop — double tap, owner and member at once, the
auto-stop racing a manual stop — finds the game already completed and charges
nothing. Behind that, the database enforces:

| Rule | Enforced by |
| --- | --- |
| One running game per member | unique index `sessions_one_running_per_member` (where status = 'running') |
| One running game per table | unique index `sessions_one_running_per_table` (where status = 'running') |
| One charge per game | unique index `transactions_one_charge_per_session` (where type = 'charge') |
| A top-up request applied once | unique index on `transactions.idempotency_key` |
| Balance never negative | check constraint `members_credit_non_negative` |

## Security

- **Passwords** — scrypt (N=2¹⁵, r=8, p=3) with a random salt per password; the
  owner password can be stored as a hash too.
- **Sessions** — random 256-bit token in an `HttpOnly`, `SameSite=Lax` cookie,
  `Secure` with the `__Host-` prefix over HTTPS. Only a SHA-256 hash of the
  token is stored; logging out deletes it server-side.
- **CSRF** — every form and every dashboard API call carries a signed token
  bound to the browser and the login session; requests must also come from the
  app's own origin (`src/lib/security/csrf.ts`, `src/proxy.ts`).
- **Login throttling** — stored in the database, per 15 minutes: members 5
  attempts per account and 30 per address; owner 5 per address and 20 in
  total. Registrations are limited to 10 per address per hour.
- **Secrets** — only in environment variables (`.env`), never in source.
- **Authorisation** — members only ever see their own balance, games and
  bills; other players' names never reach the members app.
- **Forgotten passwords** — the owner can issue a one-time temporary password
  (Members → key button); the member replaces it under Account.
- **Headers** — `nosniff`, referrer policy, HSTS over HTTPS, and
  `frame-ancestors 'none'` unless `ALLOW_EMBEDDING=true`.

## Tests

```bash
npx vitest run
```

- `tests/billing.test.ts` — per-minute pricing, rounding, minimum balance,
  auto-stop moment, bills clamped to credit, top-up limits (incl. 5,000 random games).
- `tests/money.test.ts` — rupees ⇄ paise parsing and formatting, input validation.
- `tests/security.test.ts` — password hashing (incl. the owner-hash script),
  CSRF token signing and origin checks, cookie policy.
- `tests/integration/billing-flow.test.ts` — against a real PostgreSQL
  (`DATABASE_URL`): eight simultaneous Stops charge once, six simultaneous
  Starts give the table to one member, auto-stop at the exact run-out moment,
  top-up extends a running game, idempotent top-ups, database guards. The
  tests create their own members and tables and delete them afterwards; they
  are skipped when `DATABASE_URL` is not set.

## Folder structure

```
src/
  app/
    page.tsx                     landing page
    members/                     MEMBERS APP
      page.tsx                     credit, free tables, running game
      login/ register/             sign-in and sign-up pages
      history/  bills/[id]/        past bills, top-ups, receipt
      account/                     change password
      auth/*/route.ts              form handlers: login, register, logout, password
      game/*/route.ts              form handlers: start, stop
      LiveGame.tsx                 live timer (displays the server clock)
    owner/                       OWNER DASHBOARD
      login/  auth/*/route.ts      sign-in page and handlers
      (panel)/                     live tables, members, bills, logs, settings
      _components/                 live board, add-credit dialog, settings forms
    api/
      owner/*/route.ts             dashboard API (session + CSRF protected)
      cron/sweep/route.ts          optional external trigger for auto-stop
      health/route.ts
  db/
    schema.ts                    tables, unique indexes, check constraints
    index.ts  errors.ts
  lib/
    billing.ts                   billing rules (pure, unit-tested)
    money.ts  format.ts  validation.ts  config.ts
    services/                    games, credit, members, settings, reports, logs
    security/                    password, sessions, cookies, csrf, rate-limit, auth
    jobs.ts                      background auto-stop job
  instrumentation.ts             starts the job at server boot
  proxy.ts                       CSRF seed cookie + security headers
tests/                           unit and integration tests
scripts/hash-password.mjs        creates OWNER_PASSWORD_HASH
```

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `SESSION_SECRET` | yes | signs CSRF tokens (32+ characters) |
| `OWNER_USERNAME` | yes | owner sign-in name |
| `OWNER_PASSWORD_HASH` or `OWNER_PASSWORD` | yes | owner password (hash preferred) |
| `ALLOW_EMBEDDING` | no | `true` only for framed preview panes; default refuses framing |
| `COOKIE_SECURE` | no | force `Secure` cookies when the proxy hides HTTPS |
| `NEXT_PUBLIC_CLUB_NAME` | no | club name in the header (build time) |
| `NEXT_PUBLIC_CLUB_TIMEZONE` | no | defaults to `Asia/Kolkata` (build time) |
| `CRON_SECRET` | no | enables `POST /api/cron/sweep` |
# denAuto
