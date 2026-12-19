// GET /api/admin/finance/wallets — one wallet per tutor.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadActiveSubscriptions, loadNames } from '@/lib/finance/data';
import { loadCommissionContext } from '@/lib/finance/commissionStore';
import { resolveRate } from '@/lib/finance/commission';
import { createSupabasePayoutRepo, toPlannerLine } from '@/lib/finance/payoutRepo';
import { bankLast4, isPayable, remainingToAllocate, unpaidAmount } from '@/lib/finance/payouts';
import { roundTtd, splitByRate } from '@/lib/finance/money';
import { errorResponse, serviceEnv } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const admin = getServiceClient();
  const { today } = serviceEnv();
  try {
    const [linesRes, subs, ctx, settingsRes, sentRes] = await Promise.all([
      admin
        .from('fin_payment_lines')
        .select('id, tutor_id, due_date, paid_at, class_name, tutor_amount_ttd, allocated_ttd, paid_ttd, payout_status')
        .in('payout_status', ['scheduled', 'in_batch'])
        .not('tutor_id', 'is', null)
        .limit(20000),
      loadActiveSubscriptions(admin),
      loadCommissionContext(admin),
      admin.from('fin_tutor_settings').select('tutor_id, commission_exempt, on_hold, on_hold_reason, on_hold_since, payout_schedule, minimum_payout_ttd'),
      admin.from('fin_payouts').select('tutor_id, amount_ttd').eq('status', 'sent').limit(50000),
    ]);
    if (linesRes.error) throw new Error(linesRes.error.message);
    if (settingsRes.error) throw new Error(settingsRes.error.message);
    if (sentRes.error) throw new Error(sentRes.error.message);

    const lines = ((linesRes.data ?? []) as any[]).map((r) => toPlannerLine(r));
    const settings = new Map(((settingsRes.data ?? []) as any[]).map((s) => [s.tutor_id, s]));
    const paidToDate = new Map<string, number>();
    for (const p of (sentRes.data ?? []) as any[]) paidToDate.set(p.tutor_id, roundTtd((paidToDate.get(p.tutor_id) ?? 0) + Number(p.amount_ttd)));

    const ids = new Set<string>();
    for (const l of lines) ids.add(l.tutor_id!);
    for (const s of subs) if (s.tutor_id) ids.add(s.tutor_id);
    settings.forEach((_v, k) => ids.add(k));
    paidToDate.forEach((_v, k) => ids.add(k));
    const tutorIds = Array.from(ids);

    const repo = createSupabasePayoutRepo(admin);
    const [names, advances, { data: banks }] = await Promise.all([
      loadNames(admin, tutorIds),
      repo.advanceBalances(tutorIds),
      tutorIds.length
        ? admin.from('tutor_payout_accounts').select('tutor_id, payout_account_identifier, bank_name').in('tutor_id', tutorIds)
        : Promise.resolve({ data: [] as any[] }),
    ]);
    const bankBy = new Map(((banks ?? []) as any[]).map((b) => [b.tutor_id, b]));

    const wallets = tutorIds.map((id) => {
      const mine = lines.filter((l) => l.tutor_id === id);
      const payable = mine.filter(isPayable);
      const open = roundTtd(payable.reduce((s, l) => s + remainingToAllocate(l), 0));
      const overdue = roundTtd(mine.filter((l) => l.due_date < today).reduce((s, l) => s + unpaidAmount(l), 0));
      const inPayouts = roundTtd(mine.reduce((s, l) => s + (l.allocated_ttd - l.paid_ttd), 0));
      const advance = Math.max(0, advances.get(id) ?? 0);
      const st = settings.get(id) as any;
      const { rate, source } = resolveRate(ctx, id, today);
      const bank = bankBy.get(id) as any;
      const last4 = bankLast4(bank?.payout_account_identifier);
      const renewals = subs
        .filter((s) => s.tutor_id === id && !s.cancel_at_period_end && s.current_period_end)
        .slice(0, 3)
        .map((s) => ({
          date: s.current_period_end,
          className: s.class_name,
          tutorGets: splitByRate(Number(s.class_price_ttd ?? 0), resolveRate(ctx, id, String(s.current_period_end).slice(0, 10)).rate).tutorAmount,
        }));
      return {
        tutorId: id,
        name: names.get(id)?.name ?? 'Unknown',
        email: names.get(id)?.email ?? null,
        owedOpen: open,
        availableToPay: roundTtd(Math.max(0, open - advance)),
        overdue,
        inPreparedPayouts: inPayouts,
        advance,
        paidToDate: paidToDate.get(id) ?? 0,
        renewals,
        commission: { rate, source },
        bank: last4 ? { last4, bankName: bank?.bank_name ?? null } : null,
        schedule: st?.payout_schedule ?? 'on_due_date',
        minimumPayout: Number(st?.minimum_payout_ttd ?? 0),
        onHold: !!st?.on_hold,
        holdReason: st?.on_hold_reason ?? null,
        holdSince: st?.on_hold_since ?? null,
        payableLineIds: payable.map((l) => l.id),
      };
    });
    wallets.sort((a, b) => Number(b.onHold) - Number(a.onHold) || b.overdue - a.overdue || b.owedOpen - a.owedOpen || a.name.localeCompare(b.name));

    return NextResponse.json({ today, wallets });
  } catch (err) {
    return errorResponse(err);
  }
}
