// GET /api/admin/finance/tracker?filter=open|overdue|due7|paid&currency=all|TTD|USD
// Every line owed to a tutor, by due date. TTD and USD are never added.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadNames } from '@/lib/finance/data';
import { addDays, isAmountMissing, remainingToAllocate, unpaidAmount } from '@/lib/finance/payouts';
import { toPlannerLine } from '@/lib/finance/payoutRepo';
import { errorResponse, serviceEnv } from '@/lib/finance/apiUtil';
import { roundTtd } from '@/lib/finance/money';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const COLS =
  'id, tutor_id, student_id, class_name, paid_at, due_date, currency, owed_amount, allocated_amount, paid_amount, payout_status, source';

export async function GET(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const sp = new URL(request.url).searchParams;
  const filter = sp.get('filter') ?? 'open';
  const currency = sp.get('currency');
  const admin = getServiceClient();
  const { today } = serviceEnv();
  const in7 = addDays(today, 7);

  try {
    let q = admin.from('fin_payment_lines').select(COLS);
    if (filter === 'paid') {
      q = q.eq('payout_status', 'paid').order('due_date', { ascending: false }).limit(500);
    } else {
      q = q.in('payout_status', ['scheduled', 'in_batch']).order('due_date', { ascending: true }).limit(5000);
      if (filter === 'overdue') q = q.lt('due_date', today);
      if (filter === 'due7') q = q.gte('due_date', today).lte('due_date', in7);
    }
    if (currency === 'TTD' || currency === 'USD') q = q.eq('currency', currency);
    const [{ data, error }, { data: holds }] = await Promise.all([
      q,
      admin.from('fin_tutor_settings').select('tutor_id').eq('on_hold', true),
    ]);
    if (error) throw new Error(error.message);
    const onHold = new Set(((holds ?? []) as any[]).map((h) => h.tutor_id));

    const rows = ((data ?? []) as any[]).filter((r) => {
      if (filter === 'paid') return true;
      const l = toPlannerLine(r);
      return isAmountMissing(l) || unpaidAmount(l) > 0;
    });
    const names = await loadNames(admin, rows.flatMap((r) => [r.tutor_id, r.student_id]));

    const dueSoon = { TTD: 0, USD: 0 };
    const out = rows.map((r) => {
      const l = toPlannerLine(r);
      const remaining = remainingToAllocate(l);
      const held = !!l.tutor_id && onHold.has(l.tutor_id);
      const missing = isAmountMissing(l);
      const payable = l.payout_status === 'scheduled' && !missing && remaining > 0 && !!l.tutor_id && !held;
      if (payable && l.due_date <= in7) dueSoon[l.currency] = roundTtd(dueSoon[l.currency] + remaining);
      return {
        id: l.id,
        tutor_id: l.tutor_id,
        tutor_name: l.tutor_id ? names.get(l.tutor_id)?.name ?? 'Unknown' : 'No tutor recorded',
        student_name: r.student_id ? names.get(r.student_id)?.name ?? 'Unknown' : 'Unknown',
        class_name: l.class_name,
        paid_at: l.paid_at,
        due_date: l.due_date,
        currency: l.currency,
        owed_amount: l.owed_amount,
        allocated_amount: l.allocated_amount,
        paid_amount: l.paid_amount,
        remaining,
        payout_status: l.payout_status,
        source: r.source,
        on_hold: held,
        amount_missing: missing,
        payable,
      };
    });

    return NextResponse.json({ today, rows: out, dueSoon });
  } catch (err) {
    return errorResponse(err);
  }
}
