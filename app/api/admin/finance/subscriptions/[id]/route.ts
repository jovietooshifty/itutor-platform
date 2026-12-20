// GET /api/admin/finance/subscriptions/:id
// One subscription's payment history: every paid invoice, what the student
// paid, what the tutor is owed and the payout status, plus its activity.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadNames } from '@/lib/finance/data';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const admin = getServiceClient();
  const { data: sub, error } = await admin
    .from('fin_subscriptions')
    .select('*')
    .eq('id', params.id)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!sub) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const [{ data: lines, error: lErr }, { data: activity, error: aErr }] = await Promise.all([
    admin
      .from('fin_payment_lines')
      .select(
        'id, stripe_invoice_id, paid_at, student_paid_ttd, class_price_ttd, class_price_source, commission_rate_percent, commission_ttd, tutor_amount_ttd, currency, owed_amount, allocated_amount, paid_amount, refunded_ttd, student_paid_usd, tutor_amount_usd, due_date, payout_status, paid_out_at'
      )
      .eq('stripe_subscription_id', sub.stripe_subscription_id)
      .order('paid_at', { ascending: false }),
    admin
      .from('fin_activity_log')
      .select('id, action, actor_email, before, after, note, created_at')
      .eq('entity_type', 'subscription')
      .eq('entity_id', sub.id)
      .order('created_at', { ascending: false }),
  ]);
  if (lErr || aErr) {
    return NextResponse.json({ error: (lErr || aErr)!.message }, { status: 500 });
  }

  const names = await loadNames(admin, [sub.student_id, sub.tutor_id]);

  return NextResponse.json({
    subscription: {
      ...sub,
      student_name: sub.student_id ? names.get(sub.student_id)?.name ?? 'Unknown' : 'Unknown',
      tutor_name: sub.tutor_id ? names.get(sub.tutor_id)?.name ?? 'Unknown' : 'Unknown',
    },
    lines: lines ?? [],
    activity: activity ?? [],
  });
}
