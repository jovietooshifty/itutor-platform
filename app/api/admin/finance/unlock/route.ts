// POST /api/admin/finance/unlock  { password }
// Checks the finance password against FINANCE_ADMIN_PASSWORD_HASH and sets a
// 12-hour httpOnly unlock cookie bound to this admin. Five wrong tries in 15
// minutes blocks further tries for that admin until the window passes.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { getFinanceAdmin } from '@/lib/finance/access';
import { verifyFinancePassword } from '@/lib/finance/password';
import {
  FINANCE_UNLOCK_COOKIE,
  FINANCE_UNLOCK_MS,
  createUnlockToken,
  unlockSecretsFromEnv,
} from '@/lib/finance/unlock';
import { logFinanceActivity } from '@/lib/finance/activity';
import { readJson } from '@/lib/finance/data';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;

export async function POST(request: Request) {
  const actor = await getFinanceAdmin();
  if (!actor) return NextResponse.json({ error: 'Admins only' }, { status: 403 });

  const secrets = unlockSecretsFromEnv();
  if (!secrets) {
    return NextResponse.json(
      { error: 'Finance password is not configured. Add FINANCE_ADMIN_PASSWORD_HASH on the server.' },
      { status: 503 }
    );
  }

  const admin = getServiceClient();

  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const { count } = await admin
    .from('fin_activity_log')
    .select('id', { count: 'exact', head: true })
    .eq('action', 'finance.unlock_failed')
    .eq('actor_id', actor.id)
    .gte('created_at', since);
  if ((count ?? 0) >= MAX_FAILURES) {
    return NextResponse.json(
      { error: 'Too many wrong passwords. Try again in 15 minutes.' },
      { status: 429 }
    );
  }

  const body = await readJson(request);
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!verifyFinancePassword(password, secrets.passwordHash)) {
    await logFinanceActivity(admin, actor, { action: 'finance.unlock_failed' }).catch(() => {});
    return NextResponse.json({ error: 'Wrong password' }, { status: 401 });
  }

  const { token, expiresAt } = createUnlockToken(actor.id, secrets);
  await logFinanceActivity(admin, actor, {
    action: 'finance.unlock',
    after: { expires_at: new Date(expiresAt).toISOString() },
  }).catch(() => {});

  const res = NextResponse.json({ ok: true, expiresAt });
  res.cookies.set(FINANCE_UNLOCK_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: Math.floor(FINANCE_UNLOCK_MS / 1000),
  });
  return res;
}
