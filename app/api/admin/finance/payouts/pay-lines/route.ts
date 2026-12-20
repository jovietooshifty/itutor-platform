// POST /api/admin/finance/payouts/pay-lines  { lineIds: string[], note? }
//   or                                         { tutorIds: string[], due: true }
// Prepares one payout per tutor, all in one batch, with its CSV. Nothing is
// sent: the admin pays at the bank and then marks the payouts sent.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { createSupabasePayoutRepo } from '@/lib/finance/payoutRepo';
import { payDueForTutors, payLines } from '@/lib/finance/payoutService';
import { errorResponse, isUuid, serviceEnv } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const body = await readJson(request);
  const repo = createSupabasePayoutRepo(getServiceClient());
  try {
    let plan;
    if (body?.due === true) {
      const tutorIds = Array.isArray(body.tutorIds) ? body.tutorIds.filter(isUuid) : [];
      if (tutorIds.length === 0) return NextResponse.json({ error: 'Pick a tutor' }, { status: 400 });
      plan = await payDueForTutors(repo, gate.actor, tutorIds, serviceEnv());
    } else {
      const lineIds = Array.isArray(body?.lineIds) ? body.lineIds.filter(isUuid) : [];
      const note = typeof body?.note === 'string' ? body.note.slice(0, 300) : null;
      plan = await payLines(repo, gate.actor, lineIds, serviceEnv(), note);
    }
    return NextResponse.json({
      ok: true,
      batches: plan.batches.map((b) => ({ id: b.id, currency: b.currency, total: b.total, payouts: b.payout_count })),
      payouts: plan.payouts.length,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
