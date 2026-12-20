// GET /api/admin/finance/wallets — one wallet per tutor, TTD and USD kept apart.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadActiveSubscriptions, loadNames } from '@/lib/finance/data';
import { loadCommissionContext } from '@/lib/finance/commissionStore';
import { resolveRate } from '@/lib/finance/commission';
import { LINE_COLS, createSupabasePayoutRepo, toPlannerLine } from '@/lib/finance/payoutRepo';
import { advanceKey, isAmountMissing, isPayable, remainingToAllocate, unpaidAmount } from '@/lib/finance/payouts';
import { loadBankDetails } from '@/lib/finance/bankDetails';
import { type Currency, roundTtd, splitByRate } from '@/lib/finance/money';
import { errorResponse, serviceEnv } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type M = Record<Currency, number>;
const z = (): M => ({ TTD: 0, USD: 0 });

export async function GET() {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const admin = getServiceClient();
  const { today } = serviceEnv();
  try {
    const [linesRes, subs, ctx, settingsRes, sentRes, preparedRes] = await Promise.all([
      admin.from('fin_payment_lines').select(LINE_COLS).in('payout_status', ['scheduled', 'in_batch']).not('tutor_id', 'is', null).limit(20000),
      loadActiveSubscriptions(admin),
      loadCommissionContext(admin),
      admin.from('fin_tutor_settings').select('tutor_id, on_hold, on_hold_reason, on_hold_since, payout_schedule, minimum_payout_ttd, payout_currency'),
      admin.from('fin_payouts').select('tutor_id, currency, amount').eq('status', 'sent').limit(50000),
      admin.from('fin_payouts').select('tutor_id').eq('status', 'prepared'),
    ]);
    if (linesRes.error) throw new Error(linesRes.error.message);
    if (settingsRes.error) throw new Error(settingsRes.error.message);
    if (sentRes.error) throw new Error(sentRes.error.message);

    const lines = ((linesRes.data ?? []) as any[]).map((r) => toPlannerLine(r));
    const settings = new Map(((settingsRes.data ?? []) as any[]).map((s) => [s.tutor_id, s]));
    const paidToDate = new Map<string, M>();
    for (const p of (sentRes.data ?? []) as any[]) {
      const m = paidToDate.get(p.tutor_id) ?? z();
      const c: Currency = p.currency === 'USD' ? 'USD' : 'TTD';
      m[c] = roundTtd(m[c] + Number(p.amount));
      paidToDate.set(p.tutor_id, m);
    }
    const hasPrepared = new Set(((preparedRes.data ?? []) as any[]).map((p) => p.tutor_id));

    const ids = new Set<string>();
    for (const l of lines) ids.add(l.tutor_id!);
    for (const s of subs) if (s.tutor_id) ids.add(s.tutor_id);
    settings.forEach((_v, k) => ids.add(k));
    paidToDate.forEach((_v, k) => ids.add(k));
    const tutorIds = Array.from(ids);

    const repo = createSupabasePayoutRepo(admin);
    const [names, advances, banks] = await Promise.all([
      loadNames(admin, tutorIds),
      repo.advanceBalances(tutorIds),
      loadBankDetails(admin, tutorIds),
    ]);

    const wallets = tutorIds.map((id) => {
      const mine = lines.filter((l) => l.tutor_id === id);
      const open = z();
      const overdue = z();
      const inPayouts = z();
      const advance = z();
      for (const l of mine) {
        if (isPayable(l)) open[l.currency] = roundTtd(open[l.currency] + remainingToAllocate(l));
        if (l.due_date < today) overdue[l.currency] = roundTtd(overdue[l.currency] + unpaidAmount(l));
        inPayouts[l.currency] = roundTtd(inPayouts[l.currency] + (l.allocated_amount - l.paid_amount));
      }
      for (const c of ['TTD', 'USD'] as Currency[]) advance[c] = Math.max(0, advances.get(advanceKey(id, c)) ?? 0);
      const available: M = { TTD: roundTtd(Math.max(0, open.TTD - advance.TTD)), USD: roundTtd(Math.max(0, open.USD - advance.USD)) };
      const st = settings.get(id) as any;
      const payoutCurrency: Currency = st?.payout_currency === 'USD' ? 'USD' : 'TTD';
      const { rate, source } = resolveRate(ctx, id, today);
      const bank = banks.get(id)!;
      const renewals = subs
        .filter((s) => s.tutor_id === id && !s.cancel_at_period_end && s.current_period_end)
        .slice(0, 3)
        .map((s) => ({
          date: s.current_period_end,
          className: s.class_name,
          // Expected class price in TTD (what the student is billed). A USD
          // tutor's USD amount is only known once Stripe settles the charge.
          tutorGetsTtd: splitByRate(Number(s.class_price_ttd ?? 0), resolveRate(ctx, id, String(s.current_period_end).slice(0, 10)).rate).tutorAmount,
        }));
      return {
        tutorId: id,
        name: names.get(id)?.name ?? 'Unknown',
        email: names.get(id)?.email ?? null,
        payoutCurrency,
        hasPreparedPayout: hasPrepared.has(id),
        hasPartPaidLine: mine.some((l) => l.allocated_amount > 0 && l.payout_status !== 'paid'),
        owedOpen: open,
        availableToPay: available,
        overdue,
        inPreparedPayouts: inPayouts,
        advance,
        amountMissing: mine.filter((l) => isAmountMissing(l)).length,
        paidToDate: paidToDate.get(id) ?? z(),
        renewals,
        commission: { rate, source },
        bank: {
          TTD: { last4: bank.TTD.last4, missing: bank.TTD.missing, bankName: bank.TTD.bankName },
          USD: { last4: bank.USD.last4, missing: bank.USD.missing, bankName: bank.USD.bankName },
        },
        schedule: st?.payout_schedule ?? 'on_due_date',
        minimumPayout: Number(st?.minimum_payout_ttd ?? 0),
        onHold: !!st?.on_hold,
        holdReason: st?.on_hold_reason ?? null,
        holdSince: st?.on_hold_since ?? null,
        payableLineIds: mine.filter(isPayable).map((l) => l.id),
      };
    });
    wallets.sort(
      (a, b) =>
        Number(b.onHold) - Number(a.onHold) ||
        Number(b.overdue.TTD > 0 || b.overdue.USD > 0) - Number(a.overdue.TTD > 0 || a.overdue.USD > 0) ||
        a.name.localeCompare(b.name)
    );

    return NextResponse.json({ today, wallets });
  } catch (err) {
    return errorResponse(err);
  }
}
