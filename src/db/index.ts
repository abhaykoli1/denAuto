import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const globalForDb = globalThis as typeof globalThis & {
  __snookerClubPgPool?: Pool;
};

function createPool(): Pool {
  const created = new Pool({ connectionString: databaseUrl, max: 10 });
  // Without a listener an error on an idle connection would crash the process.
  created.on("error", (error) => {
    console.error("[db] idle connection error:", error.message);
  });
  return created;
}

// One pool per process, shared by the app routes and the background sweeper.
export const pool = (globalForDb.__snookerClubPgPool ??= createPool());

export const db = drizzle(pool);

export type Db = typeof db;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Either the pool-backed client or an open transaction. */
export type Executor = Db | Tx;
