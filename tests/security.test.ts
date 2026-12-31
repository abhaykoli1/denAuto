import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildCookie, cookieContext, cookieName, expireCookie, isSecureRequest, parseCookies } from "../src/lib/security/cookies";
import { CSRF_FIELD, isSameOriginRequest, signCsrf, verifyCsrf } from "../src/lib/security/csrf";
import { hashPassword, safeEqual, verifyOwnerCredentials, verifyPassword } from "../src/lib/security/password";

const ENV_KEYS = [
  "ALLOW_EMBEDDING",
  "COOKIE_SECURE",
  "SESSION_SECRET",
  "OWNER_USERNAME",
  "OWNER_PASSWORD",
  "OWNER_PASSWORD_HASH",
] as const;
let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-test";
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

const headers = (init: Record<string, string>) => new Headers(init);

describe("password hashing", () => {
  it("verifies the right password and rejects a wrong one", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash.startsWith("scrypt:32768:8:3:")).toBe(true);
    expect(hash).not.toContain("correct horse battery");
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("correct horse batterz", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });

  it("salts every hash", async () => {
    const [a, b] = await Promise.all([hashPassword("same password"), hashPassword("same password")]);
    expect(a).not.toBe(b);
  });

  it("treats malformed or foreign hashes as no match", async () => {
    for (const stored of ["", "plaintext", "scrypt:1:8:3:abc:def", "bcrypt:32768:8:3:c2FsdHNhbHQ:aGFzaGhhc2hoYXNoaGFzaA", "scrypt:32768:8:3::"]) {
      expect(await verifyPassword("anything", stored)).toBe(false);
    }
  });

  it("accepts hashes made by scripts/hash-password.mjs", async () => {
    const output = execFileSync("node", ["scripts/hash-password.mjs", "owner password 147"], { encoding: "utf8" }).trim();
    expect(output.startsWith("OWNER_PASSWORD_HASH=scrypt:")).toBe(true);
    const hash = output.slice("OWNER_PASSWORD_HASH=".length);
    expect(await verifyPassword("owner password 147", hash)).toBe(true);
    expect(await verifyPassword("owner password 148", hash)).toBe(false);
  });

  it("compares strings without leaking length", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("owner credentials from the environment", () => {
  it("is switched off when nothing is configured", async () => {
    expect(await verifyOwnerCredentials("owner", "anything")).toBe("not_configured");
    process.env.OWNER_USERNAME = "owner";
    expect(await verifyOwnerCredentials("owner", "anything")).toBe("not_configured");
  });

  it("checks a plain OWNER_PASSWORD", async () => {
    process.env.OWNER_USERNAME = "Owner";
    process.env.OWNER_PASSWORD = "long-secret-password";
    expect(await verifyOwnerCredentials("owner", "long-secret-password")).toBe("ok");
    expect(await verifyOwnerCredentials("owner", "long-secret-passwore")).toBe("invalid");
    expect(await verifyOwnerCredentials("someone", "long-secret-password")).toBe("invalid");
  });

  it("prefers OWNER_PASSWORD_HASH over a plain password", async () => {
    process.env.OWNER_USERNAME = "owner";
    process.env.OWNER_PASSWORD = "plain-is-ignored";
    process.env.OWNER_PASSWORD_HASH = await hashPassword("hashed-password-1");
    expect(await verifyOwnerCredentials("owner", "hashed-password-1")).toBe("ok");
    expect(await verifyOwnerCredentials("owner", "plain-is-ignored")).toBe("invalid");
  });
});

describe("cookie policy", () => {
  it("uses plain Lax cookies on http://localhost", () => {
    const context = cookieContext(headers({ host: "localhost:3000", "sec-fetch-site": "same-origin" }));
    expect(context).toEqual({ secure: false, embedded: false });
    expect(cookieName("member", context)).toBe("sc_member");
    expect(buildCookie("sc_member", "tok", context, 60)).toBe("sc_member=tok; Path=/; HttpOnly; Max-Age=60; SameSite=Lax");
  });

  it("uses Secure __Host- cookies over HTTPS", () => {
    const context = cookieContext(headers({ host: "club.example", "x-forwarded-proto": "https" }));
    expect(context).toEqual({ secure: true, embedded: false });
    expect(cookieName("owner", context)).toBe("__Host-sc_owner");
    expect(buildCookie("__Host-sc_owner", "tok", context, 60)).toBe(
      "__Host-sc_owner=tok; Path=/; HttpOnly; Max-Age=60; Secure; SameSite=Lax",
    );
  });

  it("detects HTTPS behind a proxy that does not forward the protocol", () => {
    expect(isSecureRequest(headers({ host: "club.example", "sec-fetch-site": "none" }))).toBe(true);
    expect(isSecureRequest(headers({ host: "club.example", origin: "https://club.example" }))).toBe(true);
    expect(isSecureRequest(headers({ host: "club.example" }))).toBe(false);
    expect(isSecureRequest(headers({ host: "192.168.1.20:3000", origin: "http://192.168.1.20:3000" }))).toBe(false);
  });

  it("honours COOKIE_SECURE overrides", () => {
    process.env.COOKIE_SECURE = "true";
    expect(isSecureRequest(headers({ host: "localhost:3000" }))).toBe(true);
    process.env.COOKIE_SECURE = "false";
    expect(isSecureRequest(headers({ host: "club.example", "x-forwarded-proto": "https" }))).toBe(false);
  });

  it("never relaxes SameSite for framed pages unless embedding is allowed", () => {
    const framed = { host: "club.example", "x-forwarded-proto": "https", "sec-fetch-dest": "iframe" };
    expect(cookieContext(headers(framed)).embedded).toBe(false);
    expect(expireCookie("__Host-sc_member", cookieContext(headers(framed)))).toHaveLength(1);

    process.env.ALLOW_EMBEDDING = "true";
    const context = cookieContext(headers(framed));
    expect(context.embedded).toBe(true);
    expect(buildCookie("__Host-sc_member", "tok", context, 60)).toBe(
      "__Host-sc_member=tok; Path=/; HttpOnly; Max-Age=60; Secure; SameSite=None; Partitioned",
    );
    // Even with embedding allowed, a normal top-level visit keeps SameSite=Lax.
    expect(cookieContext(headers({ ...framed, "sec-fetch-dest": "document" })).embedded).toBe(false);
    expect(expireCookie("__Host-sc_member", context)).toHaveLength(2);
  });

  it("parses the Cookie header", () => {
    expect(parseCookies("a=1; sc_csrf=abc=def; b=2")).toEqual({ a: "1", sc_csrf: "abc=def", b: "2" });
    expect(parseCookies(null)).toEqual({});
  });
});

describe("CSRF protection", () => {
  const seed = "seed-seed-seed-seed-seed-seed-seed-seed-1234";

  function post(options: { token?: string | null; cookie?: string | null; extra?: Record<string, string> }): Request {
    const init: Record<string, string> = { host: "localhost:3000", ...options.extra };
    if (options.cookie !== null) init.cookie = options.cookie ?? `sc_csrf=${seed}`;
    return new Request("http://localhost:3000/members/game/start", { method: "POST", headers: init });
  }

  it("uses the documented form field name", () => {
    expect(CSRF_FIELD).toBe("csrf_token");
  });

  it("signs tokens per browser seed and per login session", () => {
    const token = signCsrf(seed, "member:1");
    expect(token).toBe(signCsrf(seed, "member:1"));
    expect(token).not.toBe(signCsrf(seed, "member:2"));
    expect(token).not.toBe(signCsrf(seed, "anon"));
    expect(token).not.toBe(signCsrf(`${seed}x`, "member:1"));
    expect(token).not.toContain(seed);
  });

  it("depends on SESSION_SECRET", () => {
    const before = signCsrf(seed, "anon");
    process.env.SESSION_SECRET = "another-secret-another-secret-another-123";
    expect(signCsrf(seed, "anon")).not.toBe(before);
  });

  it("accepts a matching token from our own pages", () => {
    const token = signCsrf(seed, "member:1");
    expect(verifyCsrf(post({}), token, "member:1")).toBe(true);
    expect(verifyCsrf(post({ extra: { "sec-fetch-site": "same-origin" } }), token, "member:1")).toBe(true);
    expect(verifyCsrf(post({ extra: { origin: "http://localhost:3000" } }), token, "member:1")).toBe(true);
  });

  it("rejects missing, forged or mis-bound tokens", () => {
    const token = signCsrf(seed, "member:1");
    expect(verifyCsrf(post({}), null, "member:1")).toBe(false);
    expect(verifyCsrf(post({}), "", "member:1")).toBe(false);
    expect(verifyCsrf(post({}), `${token.slice(0, -1)}A`, "member:1")).toBe(false);
    expect(verifyCsrf(post({}), token, "member:2")).toBe(false);
    expect(verifyCsrf(post({}), token, "anon")).toBe(false);
    expect(verifyCsrf(post({}), "x".repeat(500), "member:1")).toBe(false);
  });

  it("rejects a valid token when the seed cookie is missing or different", () => {
    const token = signCsrf(seed, "member:1");
    expect(verifyCsrf(post({ cookie: null }), token, "member:1")).toBe(false);
    expect(verifyCsrf(post({ cookie: "sc_csrf=some-other-seed-some-other-seed-12345678" }), token, "member:1")).toBe(false);
  });

  it("rejects requests that come from another site", () => {
    const token = signCsrf(seed, "member:1");
    expect(verifyCsrf(post({ extra: { "sec-fetch-site": "cross-site" } }), token, "member:1")).toBe(false);
    expect(verifyCsrf(post({ extra: { "sec-fetch-site": "same-site" } }), token, "member:1")).toBe(false);
    expect(verifyCsrf(post({ extra: { origin: "https://evil.example" } }), token, "member:1")).toBe(false);
    expect(verifyCsrf(post({ extra: { origin: "null" } }), token, "member:1")).toBe(false);
  });

  it("compares Origin with the forwarded host behind a proxy", () => {
    expect(isSameOriginRequest(headers({ host: "127.0.0.1:3000", "x-forwarded-host": "club.example", origin: "https://club.example" }))).toBe(true);
    expect(isSameOriginRequest(headers({ host: "127.0.0.1:3000", "x-forwarded-host": "club.example", origin: "https://club.example.evil.test" }))).toBe(false);
  });
});
