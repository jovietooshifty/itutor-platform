// POST /api/admin/finance/sync — "Sync with Stripe" (test mode only).

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { LiveModeRefusedError, runFullStripeSync } from '@/lib/finance/stripeSync';
import { logFinanceActivity } from '@/lib/finance/activity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST() {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const admin = getServiceClient();
  try {
    const summary = await runFullStripeSync(admin);
    await logFinanceActivity(admin, gate.actor, { action: 'stripe.sync', after: summary });
    return NextResponse.json({ ok: true, summary });
  } catch (err) {
    const message = (err as Error).message || 'Sync failed';
    console.error('[finance] sync failed:', err);
    await logFinanceActivity(admin, gate.actor, { action: 'stripe.sync_failed', note: message }).catch(() => {});
    return NextResponse.json(
      { error: message },
      { status: err instanceof LiveModeRefusedError ? 409 : 500 }
    );
  }
}
