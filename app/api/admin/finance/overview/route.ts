// GET /api/admin/finance/overview — the first Finance (new) page.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadActiveSubscriptions, loadNames } from '@/lib/finance/data';
import { loadCommissionContext } from '@/lib/finance/commissionStore';
import { resolveRate } from '@/lib/finance/commission';
import { roundTtd, splitByRate } from '@/lib/finance/money';
import { summarizeOwed } from '@/lib/finance/payouts';
import { toPlannerLine } from '@/lib/finance/payoutRepo';
import { errorResponse, serviceEnv } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const admin = getServiceClient();
  const { today } = serviceEnv();
  try {
    const [linesRes, preparedRes, holdsRes, subs, ctx] = await Promise.all([
      admin
        .from('fin_payment_lines')
        .select('id, tutor_id, due_date, paid_at, class_name, tutor_amount_ttd, allocated_ttd, paid_ttd, payout_status')
        .in('payout_status', ['scheduled', 'in_batch'])
        .limit(10000),
      admin.from('fin_payouts').select('amount_ttd').eq('status', 'prepared'),
      admin.from('fin_tutor_settings').select('tutor_id').eq('on_hold', true),
      loadActiveSubscriptions(admin),
      loadCommissionContext(admin),
    ]);
    if (linesRes.error) throw new Error(linesRes.error.message);
    if (preparedRes.error) throw new Error(preparedRes.error.message);

    const rows = (linesRes.data ?? []) as any[];
    const onHold = new Set(((holdsRes.data ?? []) as any[]).map((h) => h.tutor_id));
    const names = await loadNames(admin, rows.map((r) => r.tutor_id));
    const summary = summarizeOwed(
      rows.map((r) => ({ ...toPlannerLine(r), tutor_name: names.get(r.tutor_id)?.name ?? 'Unknown' })),
      today
    );

    const prepared = (preparedRes.data ?? []) as any[];
    let tutorPayPerMonth = 0;
    for (const s of subs) {
      const { rate } = resolveRate(ctx, s.tutor_id, today);
      tutorPayPerMonth = roundTtd(tutorPayPerMonth + splitByRate(Number(s.class_price_ttd ?? 0), rate).tutorAmount);
    }

    return NextResponse.json({
      today,
      owedNow: summary.owedNow,
      overdue: summary.overdue,
      dueIn7: summary.dueIn7,
      waitingToSend: {
        count: prepared.length,
        total: roundTtd(prepared.reduce((s, p) => s + Number(p.amount_ttd), 0)),
      },
      tutorPayPerMonth,
      needsAction: summary.needsAction.map((n) => ({ ...n, onHold: onHold.has(n.tutorId) })),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
