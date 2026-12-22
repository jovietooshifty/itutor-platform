// GET  /api/admin/finance/refunds — every refund, plus tutors on hold.
// POST /api/admin/finance/refunds  { invoiceId, amount, reason }
//   Refunds in Stripe TEST mode and adjusts the tutor's money.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadNames, readJson } from '@/lib/finance/data';
import { createSupabasePayoutRepo } from '@/lib/finance/payoutRepo';
import { createStripeRefunds, createSupabaseRefundRepo } from '@/lib/finance/refundRepo';
import { refundInvoice } from '@/lib/finance/refundService';
import { describeTutorEffect } from '@/lib/finance/refunds';
import { STRIPE_REFUND_ACTION } from '@/lib/finance/stripeRefunds';
import { assertStripeTestMode } from '@/lib/finance/stripeSync';
import { errorResponse, serviceEnv } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  const admin = getServiceClient();
  try {
    const [{ data: refunds, error }, { data: holds, error: hErr }] = await Promise.all([
      admin
        .from('fin_refunds')
        .select('id, stripe_refund_id, stripe_invoice_id, student_id, tutor_id, class_name, amount_ttd, reason, status, failure_message, source, tutor_effect, tutor_currency, open_reduction, advance_amount, absorbed_amount, note, actor_email, created_at')
        .order('created_at', { ascending: false })
        .limit(500),
      admin
        .from('fin_tutor_settings')
        .select('tutor_id, on_hold_reason, on_hold_since, on_hold_by')
        .eq('on_hold', true)
        .order('on_hold_since', { ascending: false }),
    ]);
    if (error) throw new Error(error.message);
    if (hErr) throw new Error(hErr.message);
    const names = await loadNames(admin, [
      ...((refunds ?? []) as any[]).flatMap((r) => [r.student_id, r.tutor_id]),
      ...((holds ?? []) as any[]).flatMap((h) => [h.tutor_id, h.on_hold_by]),
    ]);

    // Which refunds were made directly in Stripe: read from the activity log
    // (one 'refund.stripe_dashboard' entry per refund, written when it was
    // mirrored in).
    const ids = ((refunds ?? []) as any[]).map((r) => r.id);
    const madeInStripe = new Map<string, string>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data: acts } = await admin
        .from('fin_activity_log')
        .select('entity_id, after, created_at')
        .eq('action', STRIPE_REFUND_ACTION)
        .in('entity_id', ids.slice(i, i + 200));
      for (const a of (acts ?? []) as any[]) madeInStripe.set(a.entity_id, a.after?.refunded_in_stripe_at ?? a.created_at);
    }

    return NextResponse.json({
      refunds: ((refunds ?? []) as any[]).map((r) => ({
        ...r,
        made_in_stripe: madeInStripe.has(r.id),
        refunded_in_stripe_at: madeInStripe.get(r.id) ?? null,
        amount_ttd: Number(r.amount_ttd),
        student_name: r.student_id ? names.get(r.student_id)?.name ?? 'Unknown' : '—',
        tutor_name: r.tutor_id ? names.get(r.tutor_id)?.name ?? 'Unknown' : '—',
        effect_text:
          r.status === 'failed'
            ? `Not refunded${r.failure_message ? `: ${r.failure_message}` : ''}. Tutor money unchanged.`
            : describeTutorEffect({
                effect: r.tutor_effect,
                currency: r.tutor_currency,
                open_reduction: Number(r.open_reduction),
                advance_amount: Number(r.advance_amount),
                absorbed_amount: Number(r.absorbed_amount),
              }),
      })),
      holds: ((holds ?? []) as any[]).map((h) => ({
        tutor_id: h.tutor_id,
        tutor_name: names.get(h.tutor_id)?.name ?? 'Unknown',
        reason: h.on_hold_reason,
        since: h.on_hold_since,
        by: h.on_hold_by ? names.get(h.on_hold_by)?.email ?? names.get(h.on_hold_by)?.name ?? null : null,
      })),
    });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  try {
    assertStripeTestMode();
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 409 });
  }

  const body = await readJson(request);
  const invoiceId = typeof body?.invoiceId === 'string' && /^in_[A-Za-z0-9]+$/.test(body.invoiceId) ? body.invoiceId : null;
  const amount = Number(body?.amount);
  if (!invoiceId) return NextResponse.json({ error: 'Pick an invoice' }, { status: 400 });
  if (!Number.isFinite(amount) || amount <= 0) return NextResponse.json({ error: 'Enter an amount above zero' }, { status: 400 });

  const admin = getServiceClient();
  try {
    const record = await refundInvoice(
      { refunds: createSupabaseRefundRepo(admin), stripe: createStripeRefunds(), payouts: createSupabasePayoutRepo(admin) },
      gate.actor,
      { invoiceId, amount, reason: typeof body?.reason === 'string' ? body.reason : '' },
      serviceEnv()
    );
    const r = record.refund;
    if (r.status === 'failed') {
      return NextResponse.json({ ok: false, status: 'failed', error: `Stripe did not refund it: ${r.failure_message ?? 'unknown reason'}` }, { status: 502 });
    }
    return NextResponse.json({
      ok: true,
      status: r.status,
      effect: describeTutorEffect({
        effect: r.tutor_effect,
        currency: r.tutor_currency,
        open_reduction: r.open_reduction,
        advance_amount: r.advance_amount,
        absorbed_amount: r.absorbed_amount,
      }),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
