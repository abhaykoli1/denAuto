import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/**
 * Password hashing with scrypt (memory-hard, built into Node — no native
 * add-ons to compile). Parameters follow the OWASP recommendation
 * N=2^15, r=8, p=3 and are stored with every hash so they can be raised
 * later without breaking existing accounts.
 *
 * Stored format:  scrypt:N:r:p:<salt base64url>:<hash base64url>
 */

const PARAMS = { N: 1 << 15, r: 8, p: 3 } as const;
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;

function derive(password: string, salt: Buffer, N: number, r: number, p: number, keyLength: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, keyLength, { N, r, p, maxmem: 256 * N * r }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const key = await derive(password, salt, PARAMS.N, PARAMS.r, PARAMS.p, KEY_LENGTH);
  return ["scrypt", PARAMS.N, PARAMS.r, PARAMS.p, salt.toString("base64url"), key.toString("base64url")].join(":");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(":");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [N, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const validParams =
    Number.isInteger(N) && N >= 1 << 14 && N <= 1 << 20 && (N & (N - 1)) === 0 &&
    Number.isInteger(r) && r >= 1 && r <= 32 &&
    Number.isInteger(p) && p >= 1 && p <= 16;
  if (!validParams) return false;
  try {
    const salt = Buffer.from(parts[4], "base64url");
    const expected = Buffer.from(parts[5], "base64url");
    if (salt.length < 8 || expected.length < 16) return false;
    const actual = await derive(password, salt, N, r, p, expected.length);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | null = null;

/**
 * Spends the same time as a real check when the account does not exist, so
 * response time does not reveal which mobile numbers are registered.
 */
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword(randomBytes(16).toString("hex"));
  await verifyPassword(password, await dummyHash);
}

/** Constant-time string comparison (compares fixed-length digests). */
export function safeEqual(a: string, b: string): boolean {
  const left = createHash("sha256").update(a).digest();
  const right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
}

export type OwnerCheck = "ok" | "invalid" | "not_configured";

/**
 * The owner account lives in the environment, never in source code:
 * OWNER_USERNAME plus OWNER_PASSWORD_HASH (preferred, see scripts/hash-password.mjs)
 * or OWNER_PASSWORD. With neither set, owner login is switched off.
 */
export async function verifyOwnerCredentials(username: string, password: string): Promise<OwnerCheck> {
  const expectedUsername = process.env.OWNER_USERNAME?.trim();
  const passwordHash = process.env.OWNER_PASSWORD_HASH?.trim();
  const plainPassword = process.env.OWNER_PASSWORD;
  if (!expectedUsername || (!passwordHash && !plainPassword)) return "not_configured";

  const usernameOk = safeEqual(username.trim().toLowerCase(), expectedUsername.toLowerCase());
  const passwordOk = passwordHash
    ? await verifyPassword(password, passwordHash)
    : safeEqual(password, plainPassword ?? "");
  return usernameOk && passwordOk ? "ok" : "invalid";
}

export function ownerLoginConfigured(): boolean {
  return Boolean(
    process.env.OWNER_USERNAME?.trim() && (process.env.OWNER_PASSWORD_HASH?.trim() || process.env.OWNER_PASSWORD),
  );
}
