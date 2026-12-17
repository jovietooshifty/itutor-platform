// GET /api/admin/finance/tracker?filter=open|overdue|due7|paid
// Every line owed to a tutor, by due date.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadNames } from '@/lib/finance/data';
import { addDays, remainingToAllocate, unpaidAmount } from '@/lib/finance/payouts';
import { errorResponse, serviceEnv } from '@/lib/finance/apiUtil';
import { roundTtd } from '@/lib/finance/money';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const COLS =
  'id, tutor_id, student_id, class_name, paid_at, due_date, tutor_amount_ttd, allocated_ttd, paid_ttd, payout_status';

export async function GET(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const filter = new URL(request.url).searchParams.get('filter') ?? 'open';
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
    const [{ data, error }, { data: holds }] = await Promise.all([
      q,
      admin.from('fin_tutor_settings').select('tutor_id').eq('on_hold', true),
    ]);
    if (error) throw new Error(error.message);
    const onHold = new Set(((holds ?? []) as any[]).map((h) => h.tutor_id));

    const rows = ((data ?? []) as any[]).filter((l) => filter === 'paid' || unpaidAmount(l) > 0);
    const names = await loadNames(admin, rows.flatMap((r) => [r.tutor_id, r.student_id]));

    let tickableTotal = 0;
    const out = rows.map((l) => {
      const remaining = remainingToAllocate({ tutor_amount_ttd: Number(l.tutor_amount_ttd), allocated_ttd: Number(l.allocated_ttd) });
      const held = !!l.tutor_id && onHold.has(l.tutor_id);
      const payable = l.payout_status === 'scheduled' && remaining > 0 && !!l.tutor_id && !held;
      if (payable && l.due_date <= in7) tickableTotal = roundTtd(tickableTotal + remaining);
      return {
        id: l.id,
        tutor_id: l.tutor_id,
        tutor_name: l.tutor_id ? names.get(l.tutor_id)?.name ?? 'Unknown' : 'No tutor recorded',
        student_name: l.student_id ? names.get(l.student_id)?.name ?? 'Unknown' : 'Unknown',
        class_name: l.class_name,
        paid_at: l.paid_at,
        due_date: String(l.due_date).slice(0, 10),
        tutor_amount_ttd: Number(l.tutor_amount_ttd),
        allocated_ttd: Number(l.allocated_ttd),
        paid_ttd: Number(l.paid_ttd),
        remaining_ttd: remaining,
        payout_status: l.payout_status,
        on_hold: held,
        payable,
      };
    });

    return NextResponse.json({ today, rows: out, dueSoonTotal: tickableTotal });
  } catch (err) {
    return errorResponse(err);
  }
}
