#!/usr/bin/env node
/**
 * Prints an OWNER_PASSWORD_HASH line for .env, so the owner's password never
 * has to be stored in plain text.
 *
 *   node scripts/hash-password.mjs "my long owner password"
 *
 * Uses the same scrypt format as src/lib/security/password.ts.
 */
import { randomBytes, scryptSync } from "node:crypto";

const password = process.argv[2];
if (!password || password.length < 12) {
  console.error('Usage: node scripts/hash-password.mjs "<password of at least 12 characters>"');
  process.exit(1);
}

const N = 1 << 15;
const r = 8;
const p = 3;
const salt = randomBytes(16);
const key = scryptSync(password.normalize("NFKC"), salt, 32, { N, r, p, maxmem: 256 * N * r });

console.log(`OWNER_PASSWORD_HASH=${["scrypt", N, r, p, salt.toString("base64url"), key.toString("base64url")].join(":")}`);
