// GET /api/admin/finance/subscriptions?filter=all|students|team|billing7
// Active subscriptions only (active, trialing, past_due).

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadActiveSubscriptions, loadNames } from '@/lib/finance/data';
import { loadCommissionContext } from '@/lib/finance/commissionStore';
import { resolveRate, toTtDate } from '@/lib/finance/commission';
import { splitByRate } from '@/lib/finance/money';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export async function GET(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const filter = new URL(request.url).searchParams.get('filter') ?? 'all';
  const admin = getServiceClient();

  try {
    const [subs, ctx, { data: lastSync }] = await Promise.all([
      loadActiveSubscriptions(admin),
      loadCommissionContext(admin),
      admin
        .from('fin_activity_log')
        .select('created_at, actor_email')
        .eq('action', 'stripe.sync')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    const names = await loadNames(admin, subs.flatMap((s) => [s.student_id, s.tutor_id]));
    const today = toTtDate(Date.now());
    const now = Date.now();

    const counts = { all: subs.length, students: 0, team: 0, billing7: 0 };
    const isBilling7 = (s: any) =>
      !s.cancel_at_period_end &&
      !!s.current_period_end &&
      Date.parse(s.current_period_end) - now <= WEEK_MS;
    for (const s of subs) {
      if (s.is_team_or_test) counts.team += 1;
      else counts.students += 1;
      if (isBilling7(s)) counts.billing7 += 1;
    }

    const filtered = subs.filter((s) => {
      if (filter === 'students') return !s.is_team_or_test;
      if (filter === 'team') return s.is_team_or_test;
      if (filter === 'billing7') return isBilling7(s);
      return true;
    });

    const rows = filtered.map((s) => {
      const classPrice = Number(s.class_price_ttd ?? 0);
      const { rate, source } = resolveRate(ctx, s.tutor_id, today);
      return {
        id: s.id,
        stripe_subscription_id: s.stripe_subscription_id,
        student_name: s.student_id ? names.get(s.student_id)?.name ?? 'Unknown' : 'Unknown',
        student_email: s.student_id ? names.get(s.student_id)?.email ?? null : null,
        tutor_name: s.tutor_id ? names.get(s.tutor_id)?.name ?? 'Unknown' : 'Unknown',
        class_name: s.class_name,
        subscribed_at: s.subscribed_at,
        last_billed_at: s.last_billed_at,
        next_billing_at: s.cancel_at_period_end ? null : s.current_period_end,
        current_period_end: s.current_period_end,
        student_pays_ttd: Number(s.student_pays_ttd ?? 0),
        class_price_ttd: classPrice,
        tutor_gets_ttd: splitByRate(classPrice, rate).tutorAmount,
        commission_rate_percent: rate,
        commission_source: source,
        status: s.status,
        cancel_at_period_end: s.cancel_at_period_end,
        is_team_or_test: s.is_team_or_test,
      };
    });

    return NextResponse.json({ rows, counts, lastSync: lastSync ?? null });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
