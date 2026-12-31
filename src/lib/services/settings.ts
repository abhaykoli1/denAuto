import { and, asc, eq, sql } from "drizzle-orm";
import { db, type Executor } from "@/db";
import { uniqueViolationOf } from "@/db/errors";
import { sessions, settings, tables } from "@/db/schema";
import { isValidHourlyRate, isValidMinBalance } from "@/lib/billing";
import { DEFAULTS } from "@/lib/config";
import { formatPaise } from "@/lib/money";
import { writeLog } from "./logs";

export interface ClubSettings {
  hourlyRatePaise: number;
  minBalancePaise: number;
}

const MAX_TABLES = 40;

/** Reads the club settings, creating the default row on first use. */
export async function getSettings(exec: Executor = db): Promise<ClubSettings> {
  const read = () =>
    exec
      .select({ hourlyRatePaise: settings.hourlyRatePaise, minBalancePaise: settings.minBalancePaise })
      .from(settings)
      .where(eq(settings.id, 1));

  const [existing] = await read();
  if (existing) return existing;

  await exec
    .insert(settings)
    .values({ id: 1, hourlyRatePaise: DEFAULTS.hourlyRatePaise, minBalancePaise: DEFAULTS.minBalancePaise })
    .onConflictDoNothing();
  const [created] = await read();
  return created ?? { hourlyRatePaise: DEFAULTS.hourlyRatePaise, minBalancePaise: DEFAULTS.minBalancePaise };
}

export type UpdateSettingsResult =
  | { ok: true; settings: ClubSettings; changed: boolean }
  | { ok: false; code: "invalid_rate" | "invalid_min_balance" };

/** Changes the hourly rate and/or minimum balance. Running games keep the rate they started with. */
export async function updateSettings(patch: Partial<ClubSettings>, ip?: string | null): Promise<UpdateSettingsResult> {
  if (patch.hourlyRatePaise !== undefined && !isValidHourlyRate(patch.hourlyRatePaise)) {
    return { ok: false, code: "invalid_rate" };
  }
  if (patch.minBalancePaise !== undefined && !isValidMinBalance(patch.minBalancePaise)) {
    return { ok: false, code: "invalid_min_balance" };
  }

  return db.transaction(async (tx): Promise<UpdateSettingsResult> => {
    await getSettings(tx);
    const [current] = await tx.select().from(settings).where(eq(settings.id, 1)).for("update");
    const next: ClubSettings = {
      hourlyRatePaise: patch.hourlyRatePaise ?? current.hourlyRatePaise,
      minBalancePaise: patch.minBalancePaise ?? current.minBalancePaise,
    };
    const rateChanged = next.hourlyRatePaise !== current.hourlyRatePaise;
    const minimumChanged = next.minBalancePaise !== current.minBalancePaise;
    if (!rateChanged && !minimumChanged) return { ok: true, settings: next, changed: false };

    await tx
      .update(settings)
      .set({ ...next, updatedAt: sql`now()` })
      .where(eq(settings.id, 1));

    if (rateChanged) {
      await writeLog(tx, {
        actor: "owner",
        action: "settings.rate_changed",
        message: `Hourly rate changed from ${formatPaise(current.hourlyRatePaise)} to ${formatPaise(next.hourlyRatePaise)}`,
        meta: { fromPaise: current.hourlyRatePaise, toPaise: next.hourlyRatePaise },
        ip,
      });
    }
    if (minimumChanged) {
      await writeLog(tx, {
        actor: "owner",
        action: "settings.min_balance_changed",
        message: `Minimum balance to start changed from ${formatPaise(current.minBalancePaise)} to ${formatPaise(next.minBalancePaise)}`,
        meta: { fromPaise: current.minBalancePaise, toPaise: next.minBalancePaise },
        ip,
      });
    }
    return { ok: true, settings: next, changed: true };
  });
}

/** First-run data: the settings row and a starter set of tables. Safe to call repeatedly. */
export async function ensureSeedData(): Promise<void> {
  await getSettings();
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(tables);
  if (count === 0) {
    await db
      .insert(tables)
      .values(DEFAULTS.tableNames.map((name, index) => ({ name, position: index + 1 })))
      .onConflictDoNothing();
  }
}

export type TableChangeResult =
  | { ok: true; id: number }
  | { ok: false; code: "invalid_name" | "name_taken" | "not_found" | "table_in_use" | "too_many_tables" };

export function normalizeTableName(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const name = input.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim();
  return name.length >= 1 && name.length <= 30 ? name : null;
}

export async function createTable(nameInput: unknown, ip?: string | null): Promise<TableChangeResult> {
  const name = normalizeTableName(nameInput);
  if (!name) return { ok: false, code: "invalid_name" };
  try {
    return await db.transaction(async (tx): Promise<TableChangeResult> => {
      const [stats] = await tx
        .select({ count: sql<number>`count(*)::int`, maxPosition: sql<number>`coalesce(max(${tables.position}), 0)::int` })
        .from(tables);
      if (stats.count >= MAX_TABLES) return { ok: false, code: "too_many_tables" };
      const [created] = await tx
        .insert(tables)
        .values({ name, position: stats.maxPosition + 1 })
        .returning({ id: tables.id });
      await writeLog(tx, { actor: "owner", action: "table.created", message: `Table "${name}" added`, ip });
      return { ok: true, id: created.id };
    });
  } catch (error) {
    if (uniqueViolationOf(error) === "tables_name_unique") return { ok: false, code: "name_taken" };
    throw error;
  }
}

export async function updateTable(
  id: number,
  patch: { name?: unknown; isActive?: boolean },
  ip?: string | null,
): Promise<TableChangeResult> {
  const name = patch.name === undefined ? undefined : normalizeTableName(patch.name);
  if (name === null) return { ok: false, code: "invalid_name" };
  try {
    return await db.transaction(async (tx): Promise<TableChangeResult> => {
      const [table] = await tx.select().from(tables).where(eq(tables.id, id)).for("update");
      if (!table) return { ok: false, code: "not_found" };

      if (patch.isActive === false && table.isActive) {
        const [running] = await tx
          .select({ id: sessions.id })
          .from(sessions)
          .where(and(eq(sessions.tableId, id), eq(sessions.status, "running")));
        if (running) return { ok: false, code: "table_in_use" };
      }

      const nextName = name ?? table.name;
      const nextActive = patch.isActive ?? table.isActive;
      if (nextName === table.name && nextActive === table.isActive) return { ok: true, id };

      await tx.update(tables).set({ name: nextName, isActive: nextActive }).where(eq(tables.id, id));
      const changes: string[] = [];
      if (nextName !== table.name) changes.push(`renamed to "${nextName}"`);
      if (nextActive !== table.isActive) changes.push(nextActive ? "opened for play" : "taken out of service");
      await writeLog(tx, {
        actor: "owner",
        action: "table.updated",
        message: `Table "${table.name}" ${changes.join(" and ")}`,
        ip,
      });
      return { ok: true, id };
    });
  } catch (error) {
    if (uniqueViolationOf(error) === "tables_name_unique") return { ok: false, code: "name_taken" };
    throw error;
  }
}

export async function listTables() {
  return db.select().from(tables).orderBy(asc(tables.position), asc(tables.id));
}
