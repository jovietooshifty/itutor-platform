// POST /api/admin/finance/payouts/:id/cancel  { reason?, refundStudents?: boolean }
// Cancels a prepared payout.
//   default            its lines go back to open;
//   refundStudents     refunds the students it covered in Stripe TEST mode
//                      instead (needs a reason).
// Sent payouts can never be cancelled.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { createSupabasePayoutRepo } from '@/lib/finance/payoutRepo';
import { cancelPayout } from '@/lib/finance/payoutService';
import { createStripeRefunds, createSupabaseRefundRepo } from '@/lib/finance/refundRepo';
import { cancelPayoutByRefunding } from '@/lib/finance/refundService';
import { assertStripeTestMode } from '@/lib/finance/stripeSync';
import { errorResponse, isUuid, serviceEnv } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  if (!isUuid(params.id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await readJson(request);
  const reason = typeof body?.reason === 'string' ? body.reason.slice(0, 300) : null;
  const admin = getServiceClient();
  const payouts = createSupabasePayoutRepo(admin);

  try {
    if (body?.refundStudents === true) {
      try {
        assertStripeTestMode();
      } catch (err) {
        return NextResponse.json({ error: (err as Error).message }, { status: 409 });
      }
      const results = await cancelPayoutByRefunding(
        { refunds: createSupabaseRefundRepo(admin), stripe: createStripeRefunds(), payouts },
        gate.actor,
        params.id,
        reason ?? '',
        serviceEnv()
      );
      const failed = results.filter((r) => r.status === 'failed' || r.status === 'error');
      return NextResponse.json({ ok: failed.length === 0, refunded: results.length - failed.length, failed });
    }
    await cancelPayout(payouts, gate.actor, params.id, reason);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
