// POST /api/admin/finance/payouts/:id/cancel  { reason? }
// Cancels a prepared payout; its lines go back to open. Sent payouts can
// never be cancelled.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { createSupabasePayoutRepo } from '@/lib/finance/payoutRepo';
import { cancelPayout } from '@/lib/finance/payoutService';
import { errorResponse, isUuid } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  if (!isUuid(params.id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await readJson(request);
  try {
    await cancelPayout(
      createSupabasePayoutRepo(getServiceClient()),
      gate.actor,
      params.id,
      typeof body?.reason === 'string' ? body.reason.slice(0, 300) : null
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
