// GET /api/admin/finance/mercury — deposits (matched and not), payments not
// yet matched (last 90 days), and recent imports.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadNames } from '@/lib/finance/data';
import { addDays } from '@/lib/finance/payouts';
import { errorResponse, serviceEnv } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  const admin = getServiceClient();
  const { today } = serviceEnv();
  try {
    const [depRes, lineRes, impRes, dismissRes] = await Promise.all([
      admin
        .from('fin_bank_transactions')
        .select('id, posted_date, amount, currency, description, reference, matched_line_id, match_type, matched_at')
        .gt('amount', 0)
        .order('posted_date', { ascending: false })
        .limit(1000),
      admin
        .from('fin_payment_lines')
        .select('id, student_id, tutor_id, class_name, paid_at, paid_currency, student_paid_ttd, student_paid_usd, usd_net, source, landed_on, due_date, payout_status')
        .is('bank_txn_id', null)
        .neq('payout_status', 'cancelled')
        .gte('paid_at', `${addDays(today, -90)}T00:00:00Z`)
        .order('paid_at', { ascending: false })
        .limit(2000),
      admin.from('fin_bank_imports').select('id, filename, row_count, new_count, skipped, created_at').order('created_at', { ascending: false }).limit(20),
      admin.from('fin_exception_dismissals').select('ref_id').eq('kind', 'deposit_unmatched'),
    ]);
    if (depRes.error) throw new Error(depRes.error.message);
    if (lineRes.error) throw new Error(lineRes.error.message);

    const deposits = (depRes.data ?? []) as any[];
    const matchedLineIds = deposits.map((d) => d.matched_line_id).filter(Boolean);
    const { data: matchedLines } = matchedLineIds.length
      ? await admin.from('fin_payment_lines').select('id, student_id, tutor_id, class_name, paid_at, due_date').in('id', matchedLineIds)
      : { data: [] as any[] };
    const lines = (lineRes.data ?? []) as any[];
    const names = await loadNames(admin, [
      ...lines.flatMap((l) => [l.student_id, l.tutor_id]),
      ...((matchedLines ?? []) as any[]).flatMap((l) => [l.student_id, l.tutor_id]),
    ]);
    const nm = (id: string | null) => (id ? names.get(id)?.name ?? 'Unknown' : '—');
    const ml = new Map(((matchedLines ?? []) as any[]).map((l) => [l.id, l]));
    const ignored = new Set(((dismissRes.data ?? []) as any[]).map((d) => d.ref_id));

    return NextResponse.json({
      deposits: deposits.map((d) => {
        const l = d.matched_line_id ? (ml.get(d.matched_line_id) as any) : null;
        return {
          ...d,
          amount: Number(d.amount),
          ignored: ignored.has(d.id),
          match: l ? { lineId: l.id, student: nm(l.student_id), tutor: nm(l.tutor_id), className: l.class_name, paidAt: l.paid_at, dueDate: l.due_date } : null,
        };
      }),
      unmatchedPayments: lines.map((l) => ({
        lineId: l.id,
        student: nm(l.student_id),
        tutor: nm(l.tutor_id),
        className: l.class_name,
        paidAt: l.paid_at,
        source: l.source,
        amounts: [
          l.student_paid_usd != null ? { currency: 'USD', amount: Number(l.student_paid_usd), label: 'gross' } : null,
          l.usd_net != null ? { currency: 'USD', amount: Number(l.usd_net), label: 'net of Stripe fees' } : null,
          l.student_paid_ttd != null ? { currency: 'TTD', amount: Number(l.student_paid_ttd), label: 'paid' } : null,
        ].filter(Boolean),
      })),
      imports: impRes.data ?? [],
    });
  } catch (err) {
    return errorResponse(err);
  }
}
