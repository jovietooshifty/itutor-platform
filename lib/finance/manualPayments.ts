// Student payments that did not go through Stripe (bank transfer, cash).
// Each creates a payment line exactly like a paid Stripe invoice does:
// class price = what was received, commission at the rate in effect on the
// day it was received, due pay-by days (14) after that day.
//
// Currency: the payment is recorded in the currency it arrived in. The line
// is owed in the tutor's payout currency. When those differ, the tutor's
// amount in their currency is missing (never converted) and the line goes to
// the Exceptions queue until someone enters the real amount.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { FinanceActor } from './access';
import { logFinanceActivity } from './activity';
import { loadCommissionContext } from './commissionStore';
import { resolveRate } from './commission';
import { type Currency, roundTtd, splitByRate } from './money';
import { loadRules } from './rulesStore';
import { tutorPayoutCurrency } from './stripeSync';
import { addDays } from './payouts';

type Admin = SupabaseClient<any, 'public', any>;

export class ManualPaymentError extends Error {
  name = 'RefundError'; // shown to the admin as a 400
}

export const MANUAL_METHODS = [
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'cash', label: 'Cash' },
  { value: 'other', label: 'Other' },
] as const;

export function manualPaymentLine(a: {
  id: string;
  amount: number;
  currency: Currency;
  receivedOn: string;
  tutorCurrency: Currency;
  rate: number;
  payByDays: number;
}) {
  const amount = roundTtd(a.amount);
  const split = splitByRate(amount, a.rate);
  const ttd = a.currency === 'TTD';
  return {
    stripe_invoice_id: `manual_${a.id}`,
    stripe_subscription_id: null,
    source: 'manual' as const,
    paid_currency: a.currency,
    currency: a.tutorCurrency,
    paid_at: `${a.receivedOn}T16:00:00.000Z`, // noon in Trinidad
    due_date: addDays(a.receivedOn, a.payByDays),
    student_paid_ttd: ttd ? amount : null,
    class_price_ttd: ttd ? amount : null,
    commission_ttd: ttd ? split.commission : null,
    tutor_amount_ttd: ttd ? split.tutorAmount : null,
    student_paid_usd: ttd ? null : amount,
    class_price_usd: ttd ? null : amount,
    commission_usd: ttd ? null : split.commission,
    tutor_amount_usd: ttd ? null : split.tutorAmount,
    usd_source: ttd ? null : 'manual',
    class_price_source: 'amount_paid' as const,
    commission_rate_percent: a.rate,
    landed_on: a.receivedOn,
  };
}

export async function recordManualPayment(
  admin: Admin,
  actor: FinanceActor,
  input: {
    id: string;
    today: string;
    studentId: string;
    tutorId: string;
    className: string | null;
    amount: number;
    currency: Currency;
    receivedOn: string;
    method: string;
    note: string | null;
  }
) {
  if (!(input.amount > 0) || input.amount > 1_000_000) throw new ManualPaymentError('Enter an amount above zero.');
  if (input.currency !== 'TTD' && input.currency !== 'USD') throw new ManualPaymentError('Choose TTD or USD.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.receivedOn) || input.receivedOn > input.today) {
    throw new ManualPaymentError('Enter the date the money was received (not in the future).');
  }
  if (!MANUAL_METHODS.some((m) => m.value === input.method)) throw new ManualPaymentError('Choose how it was paid.');

  const { data: people, error: pErr } = await admin
    .from('profiles')
    .select('id, role, email, is_reviewer, is_dev_account')
    .in('id', [input.studentId, input.tutorId]);
  if (pErr) throw new Error(pErr.message);
  const tutor = (people ?? []).find((p: any) => p.id === input.tutorId) as any;
  const student = (people ?? []).find((p: any) => p.id === input.studentId) as any;
  if (!tutor || tutor.role !== 'tutor') throw new ManualPaymentError('Pick a tutor.');
  if (!student) throw new ManualPaymentError('Pick a student.');

  const [ctx, rules, tutorCurrency] = await Promise.all([
    loadCommissionContext(admin),
    loadRules(admin),
    tutorPayoutCurrency(admin, input.tutorId),
  ]);
  const { rate } = resolveRate(ctx, input.tutorId, input.receivedOn);
  const line = manualPaymentLine({
    id: input.id,
    amount: input.amount,
    currency: input.currency,
    receivedOn: input.receivedOn,
    tutorCurrency,
    rate,
    payByDays: rules.payByDays,
  });

  const { data: inserted, error } = await admin
    .from('fin_payment_lines')
    .insert({
      ...line,
      student_id: input.studentId,
      tutor_id: input.tutorId,
      class_name: input.className?.trim() || null,
      livemode: false,
    })
    .select('id')
    .single();
  if (error) throw new Error(`Could not create the tutor's line: ${error.message}`);

  const { error: mErr } = await admin.from('fin_manual_payments').insert({
    id: input.id,
    student_id: input.studentId,
    tutor_id: input.tutorId,
    class_name: input.className?.trim() || null,
    amount: roundTtd(input.amount),
    currency: input.currency,
    received_on: input.receivedOn,
    method: input.method,
    note: input.note?.trim() || null,
    line_id: (inserted as any).id,
    created_by: actor.id,
  });
  if (mErr) {
    // Keep the two together: no line without its payment record.
    await admin.from('fin_payment_lines').delete().eq('id', (inserted as any).id).eq('allocated_amount', 0);
    throw new Error(`Could not save the payment: ${mErr.message}`);
  }

  await logFinanceActivity(admin, actor, {
    action: 'payment.manual',
    entityType: 'tutor',
    entityId: input.tutorId,
    after: {
      tutor_id: input.tutorId,
      student_id: input.studentId,
      amount: roundTtd(input.amount),
      currency: input.currency,
      received_on: input.receivedOn,
      method: input.method,
      line_id: (inserted as any).id,
      tutor_currency: tutorCurrency,
      amount_missing: tutorCurrency !== input.currency,
    },
    note: input.note,
  });

  return { lineId: (inserted as any).id as string, amountMissing: tutorCurrency !== input.currency, tutorCurrency };
}
