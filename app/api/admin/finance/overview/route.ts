// GET /api/admin/finance/overview — the first Finance (new) page.
// Every amount is split TTD / USD; the two are never added together.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadActiveSubscriptions, loadNames } from '@/lib/finance/data';
import { loadCommissionContext } from '@/lib/finance/commissionStore';
import { resolveRate } from '@/lib/finance/commission';
import { roundTtd, splitByRate } from '@/lib/finance/money';
import { summarizeOwed } from '@/lib/finance/payouts';
import { toPlannerLine, LINE_COLS } from '@/lib/finance/payoutRepo';
import { loadExceptions } from '@/lib/finance/exceptions';
import { errorResponse, serviceEnv } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const admin = getServiceClient();
  const { today } = serviceEnv();
  try {
    const [linesRes, preparedRes, holdsRes, subs, ctx, exceptions] = await Promise.all([
      admin.from('fin_payment_lines').select(LINE_COLS).in('payout_status', ['scheduled', 'in_batch']).limit(20000),
      admin.from('fin_payouts').select('amount, currency').eq('status', 'prepared'),
      admin.from('fin_tutor_settings').select('tutor_id').eq('on_hold', true),
      loadActiveSubscriptions(admin),
      loadCommissionContext(admin),
      loadExceptions(admin, today),
    ]);
    if (linesRes.error) throw new Error(linesRes.error.message);
    if (preparedRes.error) throw new Error(preparedRes.error.message);

    const rows = (linesRes.data ?? []) as any[];
    const onHold = new Set(((holdsRes.data ?? []) as any[]).map((h) => h.tutor_id));
    const names = await loadNames(admin, rows.map((r) => r.tutor_id));
    const summary = summarizeOwed(
      rows.map((r) => ({ ...toPlannerLine(r), tutor_name: names.get(r.tutor_id)?.name ?? 'Unknown' })),
      today,
      onHold
    );

    const waiting = { TTD: { count: 0, total: 0 }, USD: { count: 0, total: 0 } };
    for (const p of (preparedRes.data ?? []) as any[]) {
      const c = p.currency === 'USD' ? 'USD' : 'TTD';
      waiting[c].count += 1;
      waiting[c].total = roundTtd(waiting[c].total + Number(p.amount));
    }

    // Tutor pay per month, in TTD terms from the class prices students pay.
    let tutorPayPerMonth = 0;
    for (const s of subs) {
      const { rate } = resolveRate(ctx, s.tutor_id, today);
      tutorPayPerMonth = roundTtd(tutorPayPerMonth + splitByRate(Number(s.class_price_ttd ?? 0), rate).tutorAmount);
    }

    const usdNeeds = summary.needsAction.filter((n) => n.currency === 'USD' && !n.onHold);
    return NextResponse.json({
      today,
      owedNow: summary.owedNow,
      overdue: summary.overdue,
      dueIn7: summary.dueIn7,
      amountMissing: summary.amountMissing,
      waitingToSend: waiting,
      tutorPayPerMonth,
      needsPayingInUsd: {
        total: roundTtd(usdNeeds.reduce((s, n) => s + n.amount, 0)),
        tutors: usdNeeds.length,
      },
      exceptionsCount: exceptions.length,
      needsAction: summary.needsAction,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
