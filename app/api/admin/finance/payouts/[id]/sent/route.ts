// POST /api/admin/finance/payouts/:id/sent  { paidOn?: 'YYYY-MM-DD' }
// The admin has paid this at the bank. Only a prepared payout changes.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { createSupabasePayoutRepo } from '@/lib/finance/payoutRepo';
import { markPayoutsSent } from '@/lib/finance/payoutService';
import { errorResponse, isUuid, serviceEnv } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  if (!isUuid(params.id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await readJson(request);
  try {
    const n = await markPayoutsSent(
      createSupabasePayoutRepo(getServiceClient()),
      gate.actor,
      [params.id],
      typeof body?.paidOn === 'string' ? body.paidOn : null,
      serviceEnv()
    );
    if (n === 0) return NextResponse.json({ error: 'That payout is not waiting to be sent' }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
