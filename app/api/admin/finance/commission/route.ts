// GET  /api/admin/finance/commission  — everything the Commission page shows
// POST /api/admin/finance/commission  — save a change (body = a proposal)
//
// A proposal is one of:
//   { kind: 'standard',   ratePercent, effectiveFrom }
//   { kind: 'tutor_rate', tutorId, ratePercent | null, effectiveFrom }
//   { kind: 'exempt',     tutorId, exempt }
// Saving only ever recalculates payment lines still 'scheduled'; lines in a
// payout batch or paid out never change.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadActiveSubscriptions, loadNames, readJson } from '@/lib/finance/data';
import { loadCommissionContext, saveCommissionProposal } from '@/lib/finance/commissionStore';
import {
  earningsByMonth,
  ownRateInfo,
  parseProposal,
  resolveRate,
  toTtDate,
} from '@/lib/finance/commission';
import { roundTtd, splitByRate } from '@/lib/finance/money';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const COMMISSION_ACTIONS = [
  'commission.standard_set',
  'commission.tutor_rate_set',
  'commission.tutor_rate_cleared',
  'commission.exempt_on',
  'commission.exempt_off',
];

export async function GET() {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  const admin = getServiceClient();

  try {
    const today = toTtDate(Date.now());
    const since = new Date();
    since.setMonth(since.getMonth() - 12);

    const [ctx, subs, linesRes, historyRes] = await Promise.all([
      loadCommissionContext(admin),
      loadActiveSubscriptions(admin),
      admin
        .from('fin_payment_lines')
        .select('tutor_id, paid_at, class_price_ttd, tutor_amount_ttd, payout_status, refunded_class_ttd')
        .gte('paid_at', since.toISOString()),
      admin
        .from('fin_activity_log')
        .select('id, action, actor_email, entity_id, before, after, created_at')
        .in('action', COMMISSION_ACTIONS)
        .order('created_at', { ascending: false })
        .limit(200),
    ]);
    if (linesRes.error) throw new Error(linesRes.error.message);
    if (historyRes.error) throw new Error(historyRes.error.message);

    // Standard rate now, since when, and anything scheduled.
    const standardRows = ctx.rates.filter((r) => r.tutor_id === null);
    const currentStd =
      standardRows
        .filter((r) => r.effective_from <= today)
        .sort((a, b) =>
          a.effective_from === b.effective_from
            ? (a.created_at < b.created_at ? 1 : -1)
            : a.effective_from < b.effective_from ? 1 : -1
        )[0] ?? null;
    const upcomingStd = standardRows
      .filter((r) => r.effective_from > today)
      .sort((a, b) => (a.effective_from < b.effective_from ? -1 : 1));

    // Tutors worth listing: anyone with a live subscription, a setting, an own
    // rate, or a payment line in the last 12 months.
    const tutorIds = new Set<string>();
    for (const s of subs) if (s.tutor_id) tutorIds.add(s.tutor_id);
    ctx.settings.forEach((_v, k) => tutorIds.add(k));
    for (const r of ctx.rates) if (r.tutor_id) tutorIds.add(r.tutor_id);
    for (const l of (linesRes.data ?? []) as any[]) if (l.tutor_id) tutorIds.add(l.tutor_id);

    const historyTutorIds = ((historyRes.data ?? []) as any[])
      .filter((h) => h.action !== 'commission.standard_set')
      .map((h) => h.entity_id);
    const names = await loadNames(admin, [...Array.from(tutorIds), ...historyTutorIds]);

    const monthlyByTutor = new Map<string, { prices: number; subs: number }>();
    for (const s of subs) {
      if (!s.tutor_id) continue;
      const m = monthlyByTutor.get(s.tutor_id) ?? { prices: 0, subs: 0 };
      m.prices = roundTtd(m.prices + Number(s.class_price_ttd ?? 0));
      m.subs += 1;
      monthlyByTutor.set(s.tutor_id, m);
    }

    let totPrices = 0;
    let totPay = 0;
    const tutors = Array.from(tutorIds).map((id) => {
      const { rate, source } = resolveRate(ctx, id, today);
      const own = ownRateInfo(ctx, id, today);
      const m = monthlyByTutor.get(id) ?? { prices: 0, subs: 0 };
      const pay = splitByRate(m.prices, rate).tutorAmount;
      totPrices = roundTtd(totPrices + m.prices);
      totPay = roundTtd(totPay + pay);
      return {
        tutorId: id,
        name: names.get(id)?.name ?? 'Unknown',
        email: names.get(id)?.email ?? null,
        exempt: !!ctx.settings.get(id)?.commission_exempt,
        onHold: !!ctx.settings.get(id)?.on_hold,
        rateNow: rate,
        rateSource: source,
        ownRate: own.current ? { ratePercent: own.current.rate_percent, effectiveFrom: own.current.effective_from } : null,
        upcomingOwnRate: own.upcoming
          ? { ratePercent: own.upcoming.rate_percent, effectiveFrom: own.upcoming.effective_from }
          : null,
        activeSubscriptions: m.subs,
        monthlyClassPrices: m.prices,
        monthlyPay: pay,
        monthlyItutor: roundTtd(m.prices - pay),
      };
    });
    tutors.sort((a, b) => b.monthlyClassPrices - a.monthlyClassPrices || a.name.localeCompare(b.name));

    const history = ((historyRes.data ?? []) as any[]).map((h) => ({
      id: h.id,
      action: h.action,
      who: h.actor_email ?? 'Unknown',
      scope: h.action === 'commission.standard_set' ? 'Standard' : names.get(h.entity_id)?.name ?? 'Tutor',
      before: h.before,
      after: h.after,
      createdAt: h.created_at,
    }));

    return NextResponse.json({
      today,
      standard: {
        ratePercent: currentStd?.rate_percent ?? 0,
        effectiveFrom: currentStd?.effective_from ?? null,
        upcoming: upcomingStd.map((r) => ({ ratePercent: r.rate_percent, effectiveFrom: r.effective_from })),
      },
      monthlyNow: {
        classPrices: totPrices,
        tutors: totPay,
        itutor: roundTtd(totPrices - totPay),
      },
      earnings: earningsByMonth((linesRes.data ?? []) as any[]),
      tutors,
      history,
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const proposal = parseProposal(await readJson(request));
  if (typeof proposal === 'string') return NextResponse.json({ error: proposal }, { status: 400 });

  const admin = getServiceClient();
  if (proposal.kind !== 'standard') {
    const { data: t } = await admin.from('profiles').select('id, role').eq('id', proposal.tutorId).maybeSingle();
    if (!t || (t as any).role !== 'tutor') {
      return NextResponse.json({ error: 'That account is not a tutor' }, { status: 400 });
    }
  }

  try {
    const result = await saveCommissionProposal(admin, gate.actor, proposal);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
