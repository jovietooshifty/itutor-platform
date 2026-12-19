// POST /api/admin/finance/refunds/preview  { invoiceId, amount }
// What a refund would do to the tutor's money. Refunds nothing.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { createSupabasePayoutRepo } from '@/lib/finance/payoutRepo';
import { createStripeRefunds, createSupabaseRefundRepo } from '@/lib/finance/refundRepo';
import { previewRefund } from '@/lib/finance/refundService';
import { errorResponse } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  const body = await readJson(request);
  const invoiceId = typeof body?.invoiceId === 'string' ? body.invoiceId : '';
  const amount = Number(body?.amount);
  if (!invoiceId) return NextResponse.json({ error: 'Pick an invoice' }, { status: 400 });

  const admin = getServiceClient();
  try {
    const p = await previewRefund(
      { refunds: createSupabaseRefundRepo(admin), stripe: createStripeRefunds(), payouts: createSupabasePayoutRepo(admin) },
      invoiceId,
      Number.isFinite(amount) && amount > 0 ? amount : 0.01
    );
    return NextResponse.json({ refundable: p.refundable, effect: p.effectText, plan: p.plan });
  } catch (err) {
    return errorResponse(err);
  }
}
