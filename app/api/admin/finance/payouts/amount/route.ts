// POST /api/admin/finance/payouts/amount
//   { kind: 'part' | 'one_off', tutorId, amount, note? }
//   { kind: 'recorded', tutorId, amount, method, paidOn, note? }
// part      — oldest lines first, at most what is owed.
// one_off   — any amount; extra over what is owed becomes an advance once sent.
// recorded  — already paid elsewhere; saved as Sent, clears the oldest lines.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { createSupabasePayoutRepo } from '@/lib/finance/payoutRepo';
import { payAmount } from '@/lib/finance/payoutService';
import { errorResponse, isUuid, serviceEnv } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const body = await readJson(request);
  const kind = body?.kind;
  if (kind !== 'part' && kind !== 'one_off' && kind !== 'recorded') {
    return NextResponse.json({ error: 'Unknown payout type' }, { status: 400 });
  }
  if (!isUuid(body?.tutorId)) return NextResponse.json({ error: 'Pick a tutor' }, { status: 400 });
  const amount = Number(body?.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) {
    return NextResponse.json({ error: 'Enter an amount above zero' }, { status: 400 });
  }

  try {
    const plan = await payAmount(
      createSupabasePayoutRepo(getServiceClient()),
      gate.actor,
      {
        kind,
        tutorId: body.tutorId,
        currency: body.currency === 'USD' ? 'USD' : 'TTD',
        amount,
        method: typeof body.method === 'string' ? body.method : null,
        paidOn: typeof body.paidOn === 'string' ? body.paidOn : null,
        note: typeof body.note === 'string' ? body.note.slice(0, 300) : null,
      },
      serviceEnv()
    );
    const p = plan.payouts[0];
    return NextResponse.json({
      ok: true,
      batchId: plan.batches[0]?.id ?? null,
      currency: p.currency,
      payoutId: p.id,
      linesCovered: p.line_count,
      advanceCreated: p.advance_created,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
