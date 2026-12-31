/** Helpers for reading PostgreSQL error details through Drizzle's wrappers. */

export interface PgErrorInfo {
  /** Five-character SQLSTATE, e.g. 23505 for a unique violation. */
  code: string;
  constraint?: string;
}

export function pgErrorOf(error: unknown): PgErrorInfo | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const candidate = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof candidate.code === "string" && /^[0-9A-Z]{5}$/.test(candidate.code)) {
      return {
        code: candidate.code,
        constraint: typeof candidate.constraint === "string" ? candidate.constraint : undefined,
      };
    }
    current = candidate.cause;
  }
  return null;
}

/** Name of the violated unique constraint, or null if the error is something else. */
export function uniqueViolationOf(error: unknown): string | null {
  const info = pgErrorOf(error);
  return info?.code === "23505" ? (info.constraint ?? "") : null;
}
