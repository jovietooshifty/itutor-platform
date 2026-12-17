// GET /api/admin/finance/batches — every payout batch, newest first.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadNames } from '@/lib/finance/data';
import { errorResponse } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const admin = getServiceClient();
  try {
    const { data: batches, error } = await admin
      .from('fin_payout_batches')
      .select('id, status, total_ttd, payout_count, csv_filename, note, created_at, sent_at')
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);
    const ids = ((batches ?? []) as any[]).map((b) => b.id);

    const payouts: any[] = [];
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error: pErr } = await admin
        .from('fin_payouts')
        .select('id, batch_id, tutor_id, status, amount_ttd')
        .in('batch_id', ids.slice(i, i + 200));
      if (pErr) throw new Error(pErr.message);
      payouts.push(...(data ?? []));
    }
    const names = await loadNames(admin, payouts.map((p) => p.tutor_id));

    return NextResponse.json({
      batches: ((batches ?? []) as any[]).map((b) => {
        const mine = payouts.filter((p) => p.batch_id === b.id);
        return {
          ...b,
          total_ttd: Number(b.total_ttd),
          tutors: Array.from(new Set(mine.map((p) => names.get(p.tutor_id)?.name ?? 'Unknown'))),
          prepared: mine.filter((p) => p.status === 'prepared').length,
          sent: mine.filter((p) => p.status === 'sent').length,
        };
      }),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
