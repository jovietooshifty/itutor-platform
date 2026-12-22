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

    // The most recent paid invoice of each subscription, and whether it was
    // refunded (refunded_ttd counts refunds made here and in Stripe).
    const lastPayment = new Map<string, { paidAt: string; paid: number; refunded: number }>();
    const subIds = filtered.map((s) => s.stripe_subscription_id);
    for (let i = 0; i < subIds.length; i += 200) {
      const { data: ls } = await admin
        .from('fin_payment_lines')
        .select('stripe_subscription_id, paid_at, student_paid_ttd, refunded_ttd')
        .in('stripe_subscription_id', subIds.slice(i, i + 200));
      for (const l of (ls ?? []) as any[]) {
        const cur = lastPayment.get(l.stripe_subscription_id);
        if (!cur || l.paid_at > cur.paidAt) {
          lastPayment.set(l.stripe_subscription_id, {
            paidAt: l.paid_at,
            paid: Number(l.student_paid_ttd ?? 0),
            refunded: Number(l.refunded_ttd ?? 0),
          });
        }
      }
    }

    const rows = filtered.map((s) => {
      const classPrice = Number(s.class_price_ttd ?? 0);
      const { rate, source } = resolveRate(ctx, s.tutor_id, today);
      const last = lastPayment.get(s.stripe_subscription_id);
      const lastRefunded =
        last && last.refunded > 0 ? (last.refunded >= last.paid - 0.005 ? ('full' as const) : ('part' as const)) : null;
      return {
        id: s.id,
        last_payment_refunded: lastRefunded,
        last_payment_refunded_ttd: lastRefunded ? last!.refunded : 0,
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
