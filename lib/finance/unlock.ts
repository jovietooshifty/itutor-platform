// Finance unlock token. Server only (Node crypto).
//
// After the finance password is entered, the browser gets an httpOnly cookie:
//     <userId>.<expiresAtMs>.<hmac>
// The HMAC key is derived from SUPABASE_SERVICE_ROLE_KEY and
// FINANCE_ADMIN_PASSWORD_HASH together, so:
//   - nobody without server secrets can mint one;
//   - changing the finance password (new hash) locks everyone out at once;
//   - the token is bound to one admin account; another login in the same
//     browser does not inherit it.

import { createHash, createHmac, timingSafeEqual } from 'crypto';

export const FINANCE_UNLOCK_COOKIE = 'itutor_finance_unlock';
export const FINANCE_UNLOCK_MS = 12 * 60 * 60 * 1000;

function signingKey(serviceKey: string, passwordHash: string): Buffer {
  return createHash('sha256')
    .update(`itutor-finance-unlock|${serviceKey}|${passwordHash}`)
    .digest();
}

function sign(payload: string, key: Buffer): string {
  return createHmac('sha256', key).update(payload).digest('base64url');
}

export function createUnlockToken(
  userId: string,
  secrets: { serviceKey: string; passwordHash: string },
  now: number = Date.now()
): { token: string; expiresAt: number } {
  const expiresAt = now + FINANCE_UNLOCK_MS;
  const payload = `${userId}.${expiresAt}`;
  const key = signingKey(secrets.serviceKey, secrets.passwordHash);
  return { token: `${payload}.${sign(payload, key)}`, expiresAt };
}

export function verifyUnlockToken(
  token: string | undefined | null,
  userId: string,
  secrets: { serviceKey: string; passwordHash: string },
  now: number = Date.now()
): { ok: true; expiresAt: number } | { ok: false } {
  if (!token || !userId || !secrets.serviceKey || !secrets.passwordHash) return { ok: false };
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false };
  const [tokUser, expRaw, mac] = parts;
  if (tokUser !== userId) return { ok: false };
  const expiresAt = Number(expRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return { ok: false };
  // Never honour a token that claims to last longer than an unlock can.
  if (expiresAt - now > FINANCE_UNLOCK_MS + 60_000) return { ok: false };
  const key = signingKey(secrets.serviceKey, secrets.passwordHash);
  const expected = Buffer.from(sign(`${tokUser}.${expRaw}`, key));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false };
  return { ok: true, expiresAt };
}

export function unlockSecretsFromEnv(): { serviceKey: string; passwordHash: string } | null {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  const passwordHash = (process.env.FINANCE_ADMIN_PASSWORD_HASH ?? '').trim();
  if (!serviceKey || !passwordHash) return null;
  return { serviceKey, passwordHash };
}
