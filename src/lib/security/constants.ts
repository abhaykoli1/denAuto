/** Names shared by server code, the proxy and client components (no Node-only imports here). */

/** Hidden form field carrying the CSRF token. */
export const CSRF_FIELD = "csrf_token";
/** Header carrying the CSRF token on dashboard API calls. */
export const CSRF_HEADER = "x-csrf-token";
/** Request header through which the proxy hands the CSRF seed to server-rendered pages. */
export const CSRF_SEED_HEADER = "x-csrf-seed";
