// GET /api/cron/confirm-paid-joins — daily.
//
// Moves paid joins from pending to confirmed once the joining payment is still
// paid, the student has attended at least one session of the class, and 14
// days have passed (migration 311, Marketing Admin Account Spec). Refunds are
// handled as they happen by the trigger on subscription_payments; this only
// confirms. Protected by CRON_SECRET; idempotent, so a manual rerun is safe.

import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { isMissingSchema } from '@/lib/supabase/schemaErrors';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { data, error } = await getServiceClient().rpc('confirm_paid_joins');
  if (error) {
    if (isMissingSchema(error)) return NextResponse.json({ skipped: 'migration 311 not applied' });
    console.error('[cron/confirm-paid-joins] failed:', error.message);
    // 500 so the failure shows in the cron log instead of passing silently.
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ confirmed: Number(data ?? 0) });
}
