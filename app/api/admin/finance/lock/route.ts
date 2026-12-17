// POST /api/admin/finance/lock — clears the finance unlock cookie.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { getFinanceAdmin } from '@/lib/finance/access';
import { FINANCE_UNLOCK_COOKIE } from '@/lib/finance/unlock';
import { logFinanceActivity } from '@/lib/finance/activity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST() {
  const actor = await getFinanceAdmin();
  const res = NextResponse.json({ ok: true });
  // Always clear, even for a non-admin: locking can never be harmful.
  res.cookies.set(FINANCE_UNLOCK_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: 0,
  });
  if (actor) {
    await logFinanceActivity(getServiceClient(), actor, { action: 'finance.lock' }).catch(() => {});
  }
  return res;
}
