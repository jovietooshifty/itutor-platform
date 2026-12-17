// Finance password hashing. Server only (Node crypto).
//
// Format:  scrypt:<N>:<r>:<p>:<salt base64url>:<hash base64url>
//
// No `$` anywhere on purpose: Next.js expands `$NAME` inside .env files, which
// would silently corrupt a bcrypt/argon-style `$...$` hash.
//
// Create one with:  node scripts/finance-password-hash.mjs

import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 32;

export function hashFinancePassword(password: string): string {
  if (!password || password.length < 10) {
    throw new Error('Finance password must be at least 10 characters');
  }
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEYLEN, { N, r: R, p: P });
  return ['scrypt', N, R, P, salt.toString('base64url'), hash.toString('base64url')].join(':');
}

export function verifyFinancePassword(password: string, stored: string | undefined | null): boolean {
  if (!password || !stored) return false;
  const parts = stored.trim().split(':');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (![n, r, p].every((x) => Number.isInteger(x) && x > 0)) return false;
  // Refuse absurd parameters so a bad env value cannot hang the server.
  if (n > 2 ** 20 || r > 32 || p > 16) return false;
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[4], 'base64url');
    expected = Buffer.from(parts[5], 'base64url');
  } catch {
    return false;
  }
  if (salt.length < 8 || expected.length < 16) return false;
  const actual = scryptSync(password, salt, expected.length, {
    N: n,
    r,
    p,
    maxmem: 256 * n * r + 1024 * 1024,
  });
  return timingSafeEqual(actual, expected);
}
