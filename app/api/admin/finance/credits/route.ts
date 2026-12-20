// GET /api/admin/finance/credits?from&to
// Who used credits and codes, and who funded it.
//   - Credits (referrals, campaign codes, admin grants) are always funded by
//     iTutor: the tutor is paid on the full class price.
//   - Other coupons on Stripe invoices are carried by whoever the payout
//     rule says (iTutor by default).
// Read-only. The credit programme itself is still run from Campaign Codes and
// Credits & Referrals.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadNames } from '@/lib/finance/data';
import { loadRules } from '@/lib/finance/rulesStore';
import { addDays } from '@/lib/finance/payouts';
import { roundTtd } from '@/lib/finance/money';
import { errorResponse, serviceEnv } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const SOURCE_LABEL: Record<string, string> = { referral: 'Referral', campaign_code: 'Campaign code', admin: 'Admin grant' };

export async function GET(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  const sp = new URL(request.url).searchParams;
  const { today } = serviceEnv();
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.get('from') ?? '') ? sp.get('from')! : addDays(today, -90);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.get('to') ?? '') ? sp.get('to')! : today;
  const admin = getServiceClient();

  try {
    const [ledgerRes, redemptionsRes, couponsRes, rules] = await Promise.all([
      admin
        .from('credit_ledger')
        .select('id, user_id, kind, amount_ttd, source, subscription_payment_id, created_at')
        .in('kind', ['grant', 'spend', 'clawback', 'expiry', 'restore'])
        .gte('created_at', `${from}T00:00:00-04:00`)
        .lte('created_at', `${to}T23:59:59-04:00`)
        .order('created_at', { ascending: false })
        .limit(2000),
      admin
        .from('credit_redemptions')
        .select('id, user_id, campaign_id, amount_ttd, redeemed_at, reversed_at')
        .gte('redeemed_at', `${from}T00:00:00-04:00`)
        .lte('redeemed_at', `${to}T23:59:59-04:00`)
        .order('redeemed_at', { ascending: false })
        .limit(1000),
      admin
        .from('fin_invoices')
        .select('stripe_invoice_id, student_id, tutor_id, class_name, discount_total, credits_total, created_at_stripe')
        .or('discount_total.gt.0,credits_total.gt.0')
        .gte('created_at_stripe', `${from}T00:00:00-04:00`)
        .lte('created_at_stripe', `${to}T23:59:59-04:00`)
        .limit(2000),
      loadRules(admin),
    ]);
    // The credit tables belong to the credits programme; read them best-effort.
    const ledger = (ledgerRes.error ? [] : ledgerRes.data ?? []) as any[];
    const redemptions = (redemptionsRes.error ? [] : redemptionsRes.data ?? []) as any[];
    const coupons = (couponsRes.error ? [] : couponsRes.data ?? []) as any[];

    const spIds = ledger.map((l) => l.subscription_payment_id).filter(Boolean);
    const campaignIds = Array.from(new Set(redemptions.map((r) => r.campaign_id).filter(Boolean)));
    const [spRes, campRes] = await Promise.all([
      spIds.length ? admin.from('subscription_payments').select('id, group_id').in('id', spIds.slice(0, 2000)) : Promise.resolve({ data: [] as any[] }),
      campaignIds.length ? admin.from('credit_campaigns').select('id, name').in('id', campaignIds) : Promise.resolve({ data: [] as any[] }),
    ]);
    const groupIds = Array.from(new Set((((spRes as any).data ?? []) as any[]).map((s) => s.group_id).filter(Boolean)));
    const { data: groups } = groupIds.length ? await admin.from('groups').select('id, name, tutor_id').in('id', groupIds) : { data: [] as any[] };
    const spGroup = new Map((((spRes as any).data ?? []) as any[]).map((s) => [s.id, ((groups ?? []) as any[]).find((g) => g.id === s.group_id)]));
    const campaigns = new Map((((campRes as any).data ?? []) as any[]).map((c) => [c.id, c.name]));

    const names = await loadNames(admin, [
      ...ledger.map((l) => l.user_id),
      ...redemptions.map((r) => r.user_id),
      ...coupons.flatMap((c) => [c.student_id, c.tutor_id]),
      ...((groups ?? []) as any[]).map((g) => g.tutor_id),
    ]);
    const nm = (id: string | null | undefined) => (id ? names.get(id)?.name ?? 'Unknown' : '—');

    const totals = { granted: 0, spent: 0, codesRedeemed: 0, couponsItutor: 0, couponsTutor: 0 };
    for (const l of ledger) {
      if (l.kind === 'grant') totals.granted = roundTtd(totals.granted + Math.abs(Number(l.amount_ttd)));
      if (l.kind === 'spend') totals.spent = roundTtd(totals.spent + Math.abs(Number(l.amount_ttd)));
    }
    for (const r of redemptions) if (!r.reversed_at) totals.codesRedeemed = roundTtd(totals.codesRedeemed + Number(r.amount_ttd));
    for (const c of coupons) {
      if (rules.discountCarrier === 'tutor') totals.couponsTutor = roundTtd(totals.couponsTutor + Number(c.discount_total));
      else totals.couponsItutor = roundTtd(totals.couponsItutor + Number(c.discount_total));
    }

    return NextResponse.json({
      from,
      to,
      discountCarrier: rules.discountCarrier,
      totals,
      creditUse: ledger
        .filter((l) => l.kind === 'spend')
        .map((l) => {
          const g = l.subscription_payment_id ? (spGroup.get(l.subscription_payment_id) as any) : null;
          return {
            id: l.id,
            date: l.created_at,
            student: nm(l.user_id),
            amount: Math.abs(Number(l.amount_ttd)),
            className: g?.name ?? null,
            tutor: g ? nm(g.tutor_id) : '—',
            fundedBy: 'iTutor',
          };
        }),
      grants: ledger
        .filter((l) => l.kind !== 'spend')
        .map((l) => ({
          id: l.id,
          date: l.created_at,
          user: nm(l.user_id),
          kind: l.kind,
          source: SOURCE_LABEL[l.source] ?? l.source ?? '—',
          amount: Number(l.amount_ttd),
          fundedBy: 'iTutor',
        })),
      codeRedemptions: redemptions.map((r) => ({
        id: r.id,
        date: r.redeemed_at,
        student: nm(r.user_id),
        campaign: campaigns.get(r.campaign_id) ?? '—',
        amount: Number(r.amount_ttd),
        reversed: !!r.reversed_at,
        fundedBy: 'iTutor',
      })),
      invoiceDiscounts: coupons.map((c) => ({
        invoiceId: c.stripe_invoice_id,
        date: c.created_at_stripe,
        student: nm(c.student_id),
        tutor: nm(c.tutor_id),
        className: c.class_name,
        credits: Number(c.credits_total),
        coupon: Number(c.discount_total),
        couponCarriedBy: rules.discountCarrier === 'tutor' ? 'Tutor' : 'iTutor',
      })),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
