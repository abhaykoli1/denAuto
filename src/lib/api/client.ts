/**
 * Server-side client for the FastAPI backend.
 *
 * Server components run in Next.js; they call FastAPI directly
 * (API_BASE_URL, default http://127.0.0.1:8000) and forward the visitor's
 * cookies so FastAPI sees the same member/owner session. Browser code never
 * calls this — it uses same-origin /api/* which next.config.ts rewrites to
 * FastAPI.
 */
import { cookies } from "next/headers";

export const API_BASE_URL = (process.env.API_BASE_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "");

async function forwardedCookieHeader(): Promise<string | undefined> {
  try {
    const jar = await cookies();
    const all = jar.getAll();
    return all.length > 0 ? all.map((c) => `${c.name}=${c.value}`).join("; ") : undefined;
  } catch {
    return undefined; // background context (instrumentation job): no request cookies
  }
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const cookie = await forwardedCookieHeader();
  const headers = new Headers(init.headers);
  if (cookie && !headers.has("cookie")) headers.set("cookie", cookie);
  if (init.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
  return fetch(`${API_BASE_URL}${path}`, { ...init, headers, cache: "no-store" });
}

/** GET/POST JSON; returns null on any non-2xx or network error (callers fall back gracefully). */
export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T | null> {
  try {
    const response = await apiFetch(path, init);
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

/** Calls an internal FastAPI endpoint (seed/sweep/log) with the shared secret. */
export async function internalFetch(path: string, body?: unknown): Promise<Response | null> {
  const secret = process.env.INTERNAL_API_SECRET ?? process.env.CRON_SECRET ?? "";
  try {
    return await fetch(`${API_BASE_URL}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(secret ? { "x-internal-secret": secret } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
  } catch {
    return null;
  }
}
