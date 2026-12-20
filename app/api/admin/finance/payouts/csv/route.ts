// GET /api/admin/finance/payouts/csv — a CSV of every payout (download).

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { createSupabasePayoutRepo } from '@/lib/finance/payoutRepo';
import { buildPayoutCsv } from '@/lib/finance/payouts';
import { logFinanceActivity } from '@/lib/finance/activity';
import { errorResponse, serviceEnv } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const admin = getServiceClient();
  try {
    const { data, error } = await admin
      .from('fin_payouts')
      .select('id, batch_id, tutor_id, currency, amount, status, covers, paid_on, created_at')
      .order('created_at', { ascending: false })
      .limit(10000);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as any[];
    const info = await createSupabasePayoutRepo(admin).tutorInfo(Array.from(new Set(rows.map((r) => r.tutor_id))));

    const csv = buildPayoutCsv(
      rows.map((p) => ({
        payout_id: p.id,
        batch_id: p.batch_id,
        tutor_name: info.get(p.tutor_id)?.name ?? 'Unknown',
        bank_last4: info.get(p.tutor_id)?.bank[p.currency === 'USD' ? 'USD' : 'TTD'] ?? null,
        amount: Number(p.amount),
        currency: p.currency === 'USD' ? 'USD' : 'TTD',
        date: p.paid_on ?? String(p.created_at).slice(0, 10),
        covers: p.covers ?? '',
        status: p.status,
      }))
    );

    await logFinanceActivity(admin, gate.actor, {
      action: 'payout.csv_export',
      after: { payouts: rows.length },
    }).catch(() => {});

    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="itutor-all-payouts-${serviceEnv().today}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
