# Rowdy's Den — Table Billing, Café & Tournaments

Self-service table billing for a pool/snooker café: members preload credit,
start a game at a table, and are charged **per started minute** by the server
until they stop (or their credit runs out). The club also runs a café menu
members can order from their credit, and knockout/league tournaments with
entry fees and prizes — all in the same prepaid wallet.

**Stack:** Next.js 16 (frontend, server-rendered) · FastAPI (Python backend) ·
MongoDB (database). The Next.js app proxies `/api/*` to FastAPI, so the
browser only ever talks to one origin.

## Features

- **Per-minute billing, precisely.** Money is integer paise end to end. Every
  started minute counts (minimum 1). The rate is locked at game start, and a
  game auto-stops at the exact moment the member's credit can no longer pay
  for the next minute — a bill can never exceed the balance.
- **Multiple games (Pool, Snooker, PlayStation, Chess Board, any game).**
  The owner Settings page has a **Games** section: add any game with its own
  per-minute price, extra-player charge, base/max players and an on/off
  switch. Seed games: Snooker, Pool, PlayStation, Chess Board, Carrom. Each
  table is assigned one game; members see tables grouped by game ("Pool —
  from ₹4/min · 1 of 2 free"). Bills and the live board show the game name.
- **QR table joins.** Every table has a QR code (owner Settings → Tables →
  QR, print/download) to stick by the table. A member scans it, logs in and
  takes the next slot: the first scanner starts the table's timing and pays;
  later scanners join as named slots up to the game's max players (6 for
  Snooker). Slots beyond the base-player count add the extra-player charge
  to the payer's per-minute rate. Members can leave their slot anytime.
- **Per-table rates with optional extra-player charges.** Pricing resolves
  **table override → its game's rate → club default** (₹5/min for 2 players,
  +₹1/min per extra player). Each table can override its base rate,
  its extra-player rate, whether the extra-player charge applies at all, its
  base/max player counts. Rates are managed from the owner Settings page.
  Players can be added/removed mid-game; the bill is computed per minute from
  the rate segments, so each minute is charged at the rate active when it
  started.
- **Automatic table lights.** Lights switch **ON when a game or tournament
  match starts** and **OFF when it ends** (member stop, owner stop, or credit
  auto-stop) — with an optional configurable off-delay. Owners can also toggle
  a table light manually (held for a configurable number of minutes).
  `LIGHT_PROVIDER` selects `mock` (record only), `http` (POST to your relay /
  smart-switch bridge), or `off`. Every light event is logged.
- **Café ordering.** Members order food & drinks from the cafe tab, paid from
  credit; owners manage the menu and work an order queue (placed → preparing →
  served, or cancel with automatic refund).
- **Tournaments.** Owners create knockout (seeded bracket with byes) or league
  (round-robin, 3-point standings) tournaments with entry fees and prizes.
  Members register/withdraw from credit; matches are played on real tables
  (billable per minute or free, owner's choice) with the lights automation;
  the prize is credited to the champion exactly once.
- Prepaid credit with idempotent top-ups from the owner panel, exactly-once
  settlement, per-member and per-table "one running game" guarantees — all
  enforced with atomic MongoDB updates so double-taps and retries can't
  double-charge.

## Quick start

### 1. Configure

Copy `.env.example` to `.env` and fill it in:

```dotenv
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority
MONGODB_DB=denauto
SESSION_SECRET=<long random string>
OWNER_USERNAME=owner
OWNER_PASSWORD_HASH=<scrypt hash — see scripts/hash-password.mjs>
API_BASE_URL=http://127.0.0.1:8000
LIGHT_PROVIDER=mock
```

### 2. Backend (FastAPI + MongoDB)

```bash
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt
backend/.venv/bin/python -m uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port 8000
# or: npm run api
```

On startup the API connects to MongoDB, creates indexes, and seeds the club
settings, 6 tables ("Table 1"…"Table 6") and the default café menu if empty.
If MongoDB is unreachable (or `USE_INMEMORY_DB=true`), it falls back to an
in-memory database for that process — handy for demos/tests, **not**
persistent. In production, `MONGODB_URI` must point at a reachable cluster.

### 3. Frontend (Next.js)

```bash
npm install
npm run build
npm run start        # production
# or: npm run dev    # development on :3000 proxying /api to FastAPI
```

### 4. First login

- **Owner:** `/owner/login` with `OWNER_USERNAME` / the password behind
  `OWNER_PASSWORD_HASH` (generate one with `node scripts/hash-password.mjs`).
- **Members:** register at `/members/register`, then ask the owner to add
  credit from the owner panel (Members tab) before starting a game
  (default minimum balance ₹50).

## Configuration reference

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` / `MONGODB_DB` | MongoDB connection (db default `denauto`) |
| `USE_INMEMORY_DB=true` | Force the in-memory fallback (dev/tests) |
| `SESSION_SECRET` | Signs auth sessions & CSRF tokens (required in production) |
| `API_BASE_URL` | Where the Next.js server reaches FastAPI (default `http://127.0.0.1:8000`) |
| `OWNER_USERNAME`, `OWNER_PASSWORD_HASH` (or `OWNER_PASSWORD`) | Owner login |
| `COOKIE_SECURE=true` | Set behind HTTPS in production |
| `LIGHT_PROVIDER=mock\|http\|off` | Lights integration (`http` POSTs `{"device","on","table","tableId"}` to `LIGHT_RELAY_BASE_URL`, optional `LIGHT_API_KEY` header) |
| `CRON_SECRET` | Guards `POST /api/internal/sweep` for external cron jobs |

Club settings (rates, light timings, minimum balance) live in the database and
are edited from the owner Settings page — no redeploys needed. Defaults:
base ₹5/min, extra player ₹1/min (enabled), 2 base players, max 6,
minimum balance ₹50, light off-delay 0s, manual light hold 15 min.

## Tests

```bash
npm test                                   # TS units (billing, money, security)
USE_INMEMORY_DB=true backend/.venv/bin/python -m pytest backend/tests/ -q
```

## Layout

- `backend/app/` — FastAPI app: `routers/` (HTTP), `services/` (games, café,
  tournaments, lights, credits, reports), `billing.py` (pure per-minute
  segment billing), `db.py` (Motor + indexes), `security.py`.
- `src/app/` — Next.js pages: landing, `/members/*` (tables, café,
  tournaments, bills, account), `/owner/*` (live board, members, café,
  tournaments, bills, activity, settings).
- `src/lib/` — server-side FastAPI client and read-models, the TS mirror of
  the billing math (`billing.ts`, keep in sync with `backend/app/billing.py`),
  auth helpers, formatting.
