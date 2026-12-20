// GET /api/admin/finance/payouts?filter=all|prepared|sent|cancelled
// Every payout, newest first.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadNames } from '@/lib/finance/data';
import { errorResponse } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const filter = new URL(request.url).searchParams.get('filter') ?? 'all';
  const admin = getServiceClient();
  try {
    let q = admin
      .from('fin_payouts')
      .select(
        'id, batch_id, tutor_id, currency, kind, status, amount, lines_total, advance_applied, advance_created, line_count, covers, method, paid_on, note, created_at, sent_at, cancelled_at, cancel_reason'
      )
      .order('created_at', { ascending: false })
      .limit(1000);
    if (filter === 'prepared' || filter === 'sent' || filter === 'cancelled') q = q.eq('status', filter);
    const currency = new URL(request.url).searchParams.get('currency');
    if (currency === 'TTD' || currency === 'USD') q = q.eq('currency', currency);
    const [{ data, error }, { data: counts }] = await Promise.all([
      q,
      admin.from('fin_payouts').select('status'),
    ]);
    if (error) throw new Error(error.message);
    const names = await loadNames(admin, ((data ?? []) as any[]).map((p) => p.tutor_id));

    const c = { all: 0, prepared: 0, sent: 0, cancelled: 0 } as Record<string, number>;
    for (const r of (counts ?? []) as any[]) {
      c.all += 1;
      c[r.status] = (c[r.status] ?? 0) + 1;
    }

    return NextResponse.json({
      counts: c,
      payouts: ((data ?? []) as any[]).map((p) => ({
        ...p,
        amount: Number(p.amount),
        tutor_name: names.get(p.tutor_id)?.name ?? 'Unknown',
      })),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
