import { CSRF_HEADER } from "@/lib/security/constants";

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string };

/**
 * Calls an /api/owner endpoint from the dashboard. Sends the CSRF token as a
 * header for changes, and returns to the sign-in page when the session ends.
 */
export async function ownerApi<T>(
  path: string,
  options: { method?: "GET" | "POST" | "PUT" | "PATCH"; body?: unknown; csrf?: string } = {},
): Promise<ApiResult<T>> {
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (options.csrf) headers[CSRF_HEADER] = options.csrf;

    const response = await fetch(path, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: "no-store",
      credentials: "same-origin",
    });

    if (response.status === 401) {
      // A full page load on purpose: it discards every piece of in-memory dashboard state.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/owner/login?e=expired");
      return { ok: false, status: 401, message: "Your session has ended. Please sign in again." };
    }
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message =
        data && typeof data === "object" && "message" in data && typeof data.message === "string"
          ? data.message
          : "Something went wrong. Please try again.";
      return { ok: false, status: response.status, message };
    }
    return { ok: true, data: data as T };
  } catch {
    return { ok: false, status: 0, message: "Could not reach the server. Check your connection and try again." };
  }
}

/** Unique id for one "add credit" attempt, so a retry is never applied twice. */
export function newRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}
