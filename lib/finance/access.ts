// Server-side gate for Finance (new). Every /admin/finance page and every
// /api/admin/finance route goes through here — the client is never trusted.
//
//   1. signed in, profiles.role = 'admin' (reviewers and the marketing role
//      are refused: finance is not part of their job);
//   2. a valid finance unlock cookie for THIS admin, less than 12 hours old.

import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/middleware/adminAuth';
import { FINANCE_UNLOCK_COOKIE, unlockSecretsFromEnv, verifyUnlockToken } from './unlock';

export type FinanceActor = { id: string; email: string | null; name: string | null };

export type FinanceGateState =
  | { state: 'unlocked'; actor: FinanceActor; expiresAt: number }
  | { state: 'locked'; actor: FinanceActor }
  | { state: 'not_configured'; actor: FinanceActor }
  | { state: 'forbidden' };

/** Admin check only (no unlock). Used by the unlock route itself. */
export async function getFinanceAdmin(): Promise<FinanceActor | null> {
  const { error, user, profile } = await requireAdmin('full');
  if (error || !user || !profile) return null;
  if (profile.role !== 'admin') return null;
  return { id: user.id, email: profile.email ?? null, name: profile.full_name ?? null };
}

export async function getFinanceGateState(): Promise<FinanceGateState> {
  const actor = await getFinanceAdmin();
  if (!actor) return { state: 'forbidden' };
  const secrets = unlockSecretsFromEnv();
  if (!secrets) return { state: 'not_configured', actor };
  const token = cookies().get(FINANCE_UNLOCK_COOKIE)?.value;
  const v = verifyUnlockToken(token, actor.id, secrets);
  if (!v.ok) return { state: 'locked', actor };
  return { state: 'unlocked', actor, expiresAt: v.expiresAt };
}

/**
 * For API routes. Returns the actor, or a ready error response:
 *   403 not an admin · 423 finance locked · 503 password not configured.
 */
export async function requireFinance(): Promise<
  { ok: true; actor: FinanceActor } | { ok: false; response: NextResponse }
> {
  const g = await getFinanceGateState();
  if (g.state === 'unlocked') return { ok: true, actor: g.actor };
  if (g.state === 'forbidden') {
    return { ok: false, response: NextResponse.json({ error: 'Admins only' }, { status: 403 }) };
  }
  if (g.state === 'not_configured') {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Finance password is not configured (FINANCE_ADMIN_PASSWORD_HASH)', code: 'not_configured' },
        { status: 503 }
      ),
    };
  }
  return {
    ok: false,
    response: NextResponse.json({ error: 'Finance is locked', code: 'locked' }, { status: 423 }),
  };
}
