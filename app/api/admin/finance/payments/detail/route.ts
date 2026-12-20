// GET /api/admin/finance/payments/detail?key=inv:in_…|man:<id>|pay:<id>|sp:<id>|line:<id>
// The full history of one payment: the invoice, the tutor's line, the payouts
// that covered it, refunds, the Mercury deposit it landed as, and activity.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadNames } from '@/lib/finance/data';
import { tutorPayStatus, TUTOR_PAY_LABEL } from '@/lib/finance/studentPayments';
import { errorResponse, isUuid } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  const key = new URL(request.url).searchParams.get('key') ?? '';
  const [kind, ...rest] = key.split(':');
  const id = rest.join(':');
  const admin = getServiceClient();

  try {
    let line: any = null;
    let invoice: any = null;
    let manual: any = null;
    let legacy: any = null;

    if (kind === 'line' && isUuid(id)) {
      ({ data: line } = await admin.from('fin_payment_lines').select('*').eq('id', id).maybeSingle());
    } else if (kind === 'inv' && /^in_[A-Za-z0-9]+$/.test(id)) {
      ({ data: line } = await admin.from('fin_payment_lines').select('*').eq('stripe_invoice_id', id).maybeSingle());
    } else if (kind === 'man' && isUuid(id)) {
      ({ data: manual } = await admin.from('fin_manual_payments').select('*').eq('id', id).maybeSingle());
      if (manual?.line_id) ({ data: line } = await admin.from('fin_payment_lines').select('*').eq('id', manual.line_id).maybeSingle());
    } else if (kind === 'pay' && isUuid(id)) {
      ({ data: legacy } = await admin.from('payments').select('*').eq('id', id).maybeSingle());
    } else if (kind === 'sp' && isUuid(id)) {
      ({ data: legacy } = await admin.from('subscription_payments').select('*').eq('id', id).maybeSingle());
    } else {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const invoiceId = line?.stripe_invoice_id?.startsWith('in_') ? line.stripe_invoice_id : kind === 'inv' ? id : null;
    if (invoiceId) ({ data: invoice } = await admin.from('fin_invoices').select('*').eq('stripe_invoice_id', invoiceId).maybeSingle());
    if (!manual && line?.source === 'manual') {
      ({ data: manual } = await admin.from('fin_manual_payments').select('*').eq('line_id', line.id).maybeSingle());
    }
    if (!line && !invoice && !manual && !legacy) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    let allocations: any[] = [];
    let refunds: any[] = [];
    let activity: any[] = [];
    let deposit: any = null;
    if (line) {
      const [allocRes, actRes, depRes] = await Promise.all([
        admin.from('fin_payout_allocations').select('payout_id, amount, created_at').eq('line_id', line.id),
        admin.from('fin_activity_log').select('id, action, actor_email, after, note, created_at').eq('entity_type', 'line').eq('entity_id', line.id).order('created_at', { ascending: false }),
        line.bank_txn_id ? admin.from('fin_bank_transactions').select('id, posted_date, amount, currency, description, match_type').eq('id', line.bank_txn_id).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      const payoutIds = ((allocRes.data ?? []) as any[]).map((a) => a.payout_id);
      const { data: payouts } = payoutIds.length
        ? await admin.from('fin_payouts').select('id, batch_id, currency, kind, status, amount, paid_on, created_at, method').in('id', payoutIds)
        : { data: [] as any[] };
      allocations = ((allocRes.data ?? []) as any[]).map((a) => ({ ...a, payout: ((payouts ?? []) as any[]).find((p) => p.id === a.payout_id) ?? null }));
      activity = (actRes.data ?? []) as any[];
      deposit = (depRes as any).data ?? null;
    }
    if (invoiceId) {
      const { data } = await admin
        .from('fin_refunds')
        .select('id, amount_ttd, reason, status, failure_message, tutor_effect, tutor_currency, open_reduction, advance_amount, absorbed_amount, actor_email, created_at')
        .eq('stripe_invoice_id', invoiceId)
        .order('created_at', { ascending: false });
      refunds = (data ?? []) as any[];
    }

    const names = await loadNames(admin, [
      line?.student_id, line?.tutor_id, invoice?.student_id, invoice?.tutor_id, manual?.student_id, manual?.tutor_id,
      legacy?.payer_id, legacy?.student_id,
    ]);
    const nm = (x: string | null | undefined) => (x ? names.get(x)?.name ?? 'Unknown' : null);
    const lineNorm = line && {
      owed_amount: line.owed_amount == null ? null : Number(line.owed_amount),
      allocated_amount: Number(line.allocated_amount),
      paid_amount: Number(line.paid_amount),
      payout_status: line.payout_status,
    };

    return NextResponse.json({
      key,
      studentName: nm(line?.student_id ?? invoice?.student_id ?? manual?.student_id ?? legacy?.payer_id ?? legacy?.student_id),
      tutorName: nm(line?.tutor_id ?? invoice?.tutor_id ?? manual?.tutor_id),
      invoice: invoice && {
        ...invoice,
        dashboardUrl: `https://dashboard.stripe.com/test/invoices/${invoice.stripe_invoice_id}`,
      },
      manual,
      legacy: legacy && { table: kind === 'pay' ? 'payments' : 'subscription_payments', ...legacy, note: 'Tutor pay for this payment is handled by the old 1:1 / lesson payout pages.' },
      line: line && { ...line, tutorPay: TUTOR_PAY_LABEL[tutorPayStatus(lineNorm)] },
      allocations,
      refunds,
      deposit,
      activity,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
