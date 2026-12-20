// POST /api/admin/finance/lines/:id/fix
//   { action: 'set_tutor', tutorId }
//   { action: 'set_class_price', classPriceTtd }
//   { action: 'set_amount', amount }            — tutor amount in the line's currency
//   { action: 'write_off', reason }             — cancel the line without a refund
// Only lines with nothing in a payout can be fixed; every fix is logged.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { logFinanceActivity } from '@/lib/finance/activity';
import { loadCommissionContext } from '@/lib/finance/commissionStore';
import { resolveRate, toTtDate } from '@/lib/finance/commission';
import { roundTtd, splitByRate } from '@/lib/finance/money';
import { tutorPayoutCurrency, usdFigures } from '@/lib/finance/stripeSync';
import { errorResponse, isUuid } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  if (!isUuid(params.id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await readJson(request);
  const admin = getServiceClient();
  try {
    const { data: line, error } = await admin.from('fin_payment_lines').select('*').eq('id', params.id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!line) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const l = line as any;
    if (Number(l.allocated_amount) > 0 || l.payout_status === 'paid' || l.payout_status === 'cancelled') {
      return NextResponse.json({ error: 'Only a line with nothing in a payout can be changed.' }, { status: 409 });
    }

    const ctx = await loadCommissionContext(admin);
    const paidDay = toTtDate(l.paid_at);
    let update: Record<string, unknown> = {};
    let what = '';

    const recompute = (tutorId: string | null, classTtd: number | null) => {
      const { rate } = resolveRate(ctx, tutorId, paidDay);
      const ttd = classTtd == null ? null : splitByRate(classTtd, rate);
      const usd = usdFigures({
        studentPaidTtd: l.student_paid_ttd == null ? null : Number(l.student_paid_ttd),
        classPriceTtd: classTtd,
        ratePercent: rate,
        settledUsd: l.usd_source === 'stripe_balance_transaction' && l.student_paid_usd != null ? Number(l.student_paid_usd) : null,
      });
      return {
        commission_rate_percent: rate,
        ...(ttd ? { class_price_ttd: roundTtd(classTtd!), commission_ttd: ttd.commission, tutor_amount_ttd: ttd.tutorAmount } : {}),
        ...(usd.class_price_usd != null
          ? { class_price_usd: usd.class_price_usd, commission_usd: usd.commission_usd, tutor_amount_usd: usd.tutor_amount_usd }
          : {}),
      };
    };

    switch (body?.action) {
      case 'set_tutor': {
        if (!isUuid(body.tutorId)) return NextResponse.json({ error: 'Pick a tutor' }, { status: 400 });
        const { data: t } = await admin.from('profiles').select('role').eq('id', body.tutorId).maybeSingle();
        if ((t as any)?.role !== 'tutor') return NextResponse.json({ error: 'That account is not a tutor' }, { status: 400 });
        update = {
          tutor_id: body.tutorId,
          currency: await tutorPayoutCurrency(admin, body.tutorId),
          ...recompute(body.tutorId, l.class_price_ttd == null ? null : Number(l.class_price_ttd)),
        };
        what = 'tutor set';
        break;
      }
      case 'set_class_price': {
        const p = Number(body.classPriceTtd);
        if (!Number.isFinite(p) || p <= 0 || p > 100000) return NextResponse.json({ error: 'Enter the class price in TT$' }, { status: 400 });
        update = { ...recompute(l.tutor_id, p), class_price_source: 'manual' };
        what = `class price TT$${roundTtd(p).toFixed(2)}`;
        break;
      }
      case 'set_amount': {
        const a = Number(body.amount);
        if (!Number.isFinite(a) || a < 0 || a > 100000) return NextResponse.json({ error: 'Enter the amount owed to the tutor' }, { status: 400 });
        update = l.currency === 'USD' ? { tutor_amount_usd: roundTtd(a), usd_source: l.usd_source ?? 'manual' } : { tutor_amount_ttd: roundTtd(a) };
        update.amount_fixed_by = gate.actor.id;
        update.amount_fixed_at = new Date().toISOString();
        what = `${l.currency} amount owed set to ${roundTtd(a).toFixed(2)}`;
        break;
      }
      case 'write_off': {
        const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
        if (reason.length < 10) return NextResponse.json({ error: 'Give a reason (at least 10 characters)' }, { status: 400 });
        update = { payout_status: 'cancelled' };
        what = `written off: ${reason}`;
        break;
      }
      default:
        return NextResponse.json({ error: 'Unknown fix' }, { status: 400 });
    }

    const { data: done, error: uErr } = await admin
      .from('fin_payment_lines')
      .update(update)
      .eq('id', params.id)
      .eq('allocated_amount', 0)
      .in('payout_status', ['scheduled'])
      .select('id');
    if (uErr) throw new Error(uErr.message);
    if (!done?.length) return NextResponse.json({ error: 'The line changed meanwhile. Reload and try again.' }, { status: 409 });

    await logFinanceActivity(admin, gate.actor, {
      action: body.action === 'write_off' ? 'line.write_off' : 'line.fix',
      entityType: 'line',
      entityId: params.id,
      before: {
        tutor_id: l.tutor_id,
        class_price_ttd: l.class_price_ttd,
        tutor_amount_ttd: l.tutor_amount_ttd,
        tutor_amount_usd: l.tutor_amount_usd,
        currency: l.currency,
        payout_status: l.payout_status,
      },
      after: { ...update, what, tutor_id: (update.tutor_id as string) ?? l.tutor_id },
      note: body.action === 'write_off' ? body.reason : null,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
