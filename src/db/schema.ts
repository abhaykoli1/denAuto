import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Data model. The five business collections are `members`, `tables`,
 * `sessions` (games), `transactions` and `logs`; the rest is plumbing
 * (settings, login sessions, login rate limiting).
 *
 * Money is always stored as integer paise.
 */

const id = () => integer("id").primaryKey().generatedAlwaysAsIdentity();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const members = pgTable(
  "members",
  {
    id: id(),
    name: text("name").notNull(),
    /** Normalised 10-digit mobile number — the login identifier. */
    phone: text("phone").notNull(),
    passwordHash: text("password_hash").notNull(),
    creditPaise: integer("credit_paise").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("members_phone_unique").on(t.phone),
    // Last line of defence: a balance can never go below zero.
    check("members_credit_non_negative", sql`${t.creditPaise} >= 0`),
  ],
);

export const tables = pgTable(
  "tables",
  {
    id: id(),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    /** Inactive tables are out of service and cannot be started. */
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("tables_name_unique").on(t.name)],
);

/** A game on a table. `completed` rows are the bills. */
export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id),
    tableId: integer("table_id")
      .notNull()
      .references(() => tables.id),
    status: text("status", { enum: ["running", "completed"] })
      .notNull()
      .default("running"),
    /** Hourly rate locked in when the game started. */
    ratePaisePerHour: integer("rate_paise_per_hour").notNull(),
    /** Server clock — the timer never depends on the browser. */
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    billedMinutes: integer("billed_minutes"),
    amountPaise: integer("amount_paise"),
    stopReason: text("stop_reason", { enum: ["member", "owner", "credit_exhausted"] }),
  },
  (t) => [
    // Only one running game per member and per table — enforced by the database.
    uniqueIndex("sessions_one_running_per_member")
      .on(t.memberId)
      .where(sql`${t.status} = 'running'`),
    uniqueIndex("sessions_one_running_per_table")
      .on(t.tableId)
      .where(sql`${t.status} = 'running'`),
    index("sessions_member_started_idx").on(t.memberId, t.startedAt),
    index("sessions_ended_idx").on(t.endedAt),
    check("sessions_status_valid", sql`${t.status} in ('running', 'completed')`),
    check("sessions_rate_positive", sql`${t.ratePaisePerHour} > 0`),
    check(
      "sessions_completed_has_bill",
      sql`${t.status} = 'running' or (${t.endedAt} is not null and ${t.billedMinutes} is not null and ${t.amountPaise} is not null and ${t.amountPaise} >= 0)`,
    ),
  ],
);

/** Ledger of every change to a member's credit. Amounts are signed paise. */
export const transactions = pgTable(
  "transactions",
  {
    id: id(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id),
    type: text("type", { enum: ["topup", "charge"] }).notNull(),
    /** Positive for top-ups, negative (or zero) for game charges. */
    amountPaise: integer("amount_paise").notNull(),
    balanceAfterPaise: integer("balance_after_paise").notNull(),
    sessionId: integer("session_id").references(() => sessions.id),
    note: text("note"),
    /** Client-supplied key so a retried top-up request is applied once. */
    idempotencyKey: text("idempotency_key"),
    createdAt: createdAt(),
  },
  (t) => [
    // A game can be charged exactly once, whatever the application code does.
    uniqueIndex("transactions_one_charge_per_session")
      .on(t.sessionId)
      .where(sql`${t.type} = 'charge'`),
    uniqueIndex("transactions_idempotency_key_unique").on(t.idempotencyKey),
    index("transactions_member_created_idx").on(t.memberId, t.createdAt),
    index("transactions_type_created_idx").on(t.type, t.createdAt),
    check(
      "transactions_amount_matches_type",
      sql`(${t.type} = 'topup' and ${t.amountPaise} > 0 and ${t.sessionId} is null) or (${t.type} = 'charge' and ${t.amountPaise} <= 0 and ${t.sessionId} is not null)`,
    ),
    check("transactions_balance_non_negative", sql`${t.balanceAfterPaise} >= 0`),
  ],
);

/** Activity log shown on the owner dashboard. */
export const logs = pgTable(
  "logs",
  {
    id: id(),
    createdAt: createdAt(),
    actor: text("actor", { enum: ["member", "owner", "system"] }).notNull(),
    memberId: integer("member_id").references(() => members.id),
    action: text("action").notNull(),
    message: text("message").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    ip: text("ip"),
  },
  (t) => [index("logs_created_idx").on(t.createdAt), index("logs_action_idx").on(t.action, t.createdAt)],
);

/** Single-row club settings. */
export const settings = pgTable(
  "settings",
  {
    id: integer("id").primaryKey().default(1),
    hourlyRatePaise: integer("hourly_rate_paise").notNull(),
    minBalancePaise: integer("min_balance_paise").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("settings_single_row", sql`${t.id} = 1`),
    check("settings_rate_positive", sql`${t.hourlyRatePaise} > 0`),
    check("settings_min_balance_non_negative", sql`${t.minBalancePaise} >= 0`),
  ],
);

/** Login sessions. Only a SHA-256 hash of the cookie token is stored. */
export const authSessions = pgTable(
  "auth_sessions",
  {
    id: id(),
    tokenHash: text("token_hash").notNull(),
    role: text("role", { enum: ["member", "owner"] }).notNull(),
    memberId: integer("member_id").references(() => members.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex("auth_sessions_token_hash_unique").on(t.tokenHash),
    index("auth_sessions_expires_idx").on(t.expiresAt),
  ],
);

/** One row per login / registration attempt, used for rate limiting. */
export const loginAttempts = pgTable(
  "login_attempts",
  {
    id: id(),
    bucket: text("bucket").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("login_attempts_bucket_idx").on(t.bucket, t.createdAt)],
);

export type Member = typeof members.$inferSelect;
export type ClubTable = typeof tables.$inferSelect;
export type GameSession = typeof sessions.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
export type LogEntry = typeof logs.$inferSelect;
