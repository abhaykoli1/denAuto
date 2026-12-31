import { getOwnerAuth, type OwnerAuth } from "./auth";
import { CSRF_HEADER, verifyCsrf } from "./csrf";
import { json } from "./request";

/**
 * Gate for every /api/owner/* handler: a valid owner session, and for
 * anything that changes data a valid CSRF token in the X-CSRF-Token header.
 */
export async function guardOwnerApi(
  request: Request,
  options: { mutation: boolean },
): Promise<{ ok: true; auth: OwnerAuth } | { ok: false; response: Response }> {
  const auth = await getOwnerAuth();
  if (!auth) {
    return { ok: false, response: json({ error: "unauthorized", message: "Please log in again." }, 401) };
  }
  if (options.mutation && !verifyCsrf(request, request.headers.get(CSRF_HEADER), auth.csrfBinding)) {
    return {
      ok: false,
      response: json(
        { error: "csrf", message: "Security check failed, so nothing was changed. Reload the page and try again." },
        403,
      ),
    };
  }
  return { ok: true, auth };
}

export function badRequest(message: string, error = "invalid"): Response {
  return json({ error, message }, 400);
}

export function serverError(scope: string, error: unknown): Response {
  console.error(`[owner-api] ${scope} failed:`, error);
  return json({ error: "server", message: "Something went wrong on the server. Nothing was changed." }, 500);
}
