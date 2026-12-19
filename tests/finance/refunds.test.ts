import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryDb, RefundMemory, idGen } from './memoryRepo';
import { markPayoutsSent, payAmount, payLines } from '@/lib/finance/payoutService';
import { cancelPayoutByRefunding, holdTutor, refundInvoice, releaseHold } from '@/lib/finance/refundService';
import { PayoutError } from '@/lib/finance/payouts';
import { RefundError, describeTutorEffect, planRefund } from '@/lib/finance/refunds';

const ALICE = 'tutor-alice';
const ME = { id: 'admin-1', email: 'admin@myitutor.com' };
const TODAY = '2026-12-18';

let db: MemoryDb;
let rm: RefundMemory;
let env: { today: string; newId: () => string };

beforeEach(() => {
  db = new MemoryDb();
  rm = new RefundMemory(db);
  env = { today: TODAY, newId: idGen() };
  db.tutors.set(ALICE, { name: 'Alice Tutor', bankLast4: '4321' });
  // Student paid TT$263.10 (fee included) for a TT$250 class; tutor gets TT$225 at 10%.
  db.addLine({ id: 'a1', tutor_id: ALICE, due_date: '2026-12-20', tutor_amount_ttd: 225, student_paid_ttd: 263.1, stripe_invoice_id: 'in_1' });
  db.addLine({ id: 'a2', tutor_id: ALICE, due_date: '2027-01-20', tutor_amount_ttd: 225, student_paid_ttd: 263.1, stripe_invoice_id: 'in_2' });
});

describe('refund before the tutor is paid', () => {
  it('a full refund removes the open line; Stripe is refunded in cents', async () => {
    const r = await refundInvoice(rm.deps(), ME, { invoiceId: 'in_1', amount: 263.1, reason: 'Class cancelled' }, env);
    expect(rm.stripeCalls).toEqual([{ invoiceId: 'in_1', amountCents: 26310 }]);
    expect(r.refund).toMatchObject({ status: 'succeeded', tutor_effect: 'line_removed', open_reduction_ttd: 225, advance_ttd: 0 });
    expect(db.lines.get('a1')).toMatchObject({ tutor_amount_ttd: 0, payout_status: 'cancelled' });
    expect(db.activity.at(-1)).toMatchObject({ action: 'refund.create', actor_email: 'admin@myitutor.com', note: 'Class cancelled' });
    // Nothing left to refund.
    await expect(refundInvoice(rm.deps(), ME, { invoiceId: 'in_1', amount: 1, reason: 'again' }, env)).rejects.toThrow(/already been refunded/);
  });

  it('a part refund reduces the line in proportion', async () => {
    const r = await refundInvoice(rm.deps(), ME, { invoiceId: 'in_1', amount: 131.55, reason: 'Half the month' }, env);
    expect(r.refund).toMatchObject({ tutor_effect: 'line_reduced', open_reduction_ttd: 112.5 });
    expect(db.lines.get('a1')).toMatchObject({ tutor_amount_ttd: 112.5, payout_status: 'scheduled' });
    // The rest of the invoice takes exactly the rest of the tutor's share.
    const rest = await refundInvoice(rm.deps(), ME, { invoiceId: 'in_1', amount: 131.55, reason: 'Rest' }, env);
    expect(rest.refund.open_reduction_ttd).toBe(112.5);
    expect(db.lines.get('a1')!.payout_status).toBe('cancelled');
  });

  it('needs a reason and refuses more than was paid', async () => {
    await expect(refundInvoice(rm.deps(), ME, { invoiceId: 'in_1', amount: 10, reason: ' ' }, env)).rejects.toThrow(/reason/);
    await expect(refundInvoice(rm.deps(), ME, { invoiceId: 'in_1', amount: 300, reason: 'too much' }, env)).rejects.toThrow(/At most/);
    expect(rm.stripeCalls).toHaveLength(0);
  });

  it('refuses while the line is in a prepared payout', async () => {
    await payLines(db.repo(), ME, ['a1'], env);
    await expect(refundInvoice(rm.deps(), ME, { invoiceId: 'in_1', amount: 263.1, reason: 'x y z' }, env)).rejects.toThrow(/prepared payout/);
    expect(rm.stripeCalls).toHaveLength(0);
  });

  it('a failed Stripe refund is recorded as failed and changes nothing', async () => {
    rm.stripeFails = true;
    const r = await refundInvoice(rm.deps(), ME, { invoiceId: 'in_1', amount: 263.1, reason: 'Declined test' }, env);
    expect(r.refund).toMatchObject({ status: 'failed', tutor_effect: 'none', failure_message: 'Your card was declined' });
    expect(db.lines.get('a1')).toMatchObject({ tutor_amount_ttd: 225, payout_status: 'scheduled' });
    expect(db.activity.at(-1)!.action).toBe('refund.failed');
  });
});

describe('refund after the tutor was paid', () => {
  async function payA1() {
    const plan = await payLines(db.repo(), ME, ['a1'], env);
    await markPayoutsSent(db.repo(), ME, [plan.payouts[0].id], TODAY, env);
    expect(db.lines.get('a1')!.payout_status).toBe('paid');
  }

  it('rule "advance": taken off the next payout; the paid line is untouched', async () => {
    await payA1();
    const r = await refundInvoice(rm.deps(), ME, { invoiceId: 'in_1', amount: 263.1, reason: 'Refund after payout' }, env);
    expect(r.refund).toMatchObject({ tutor_effect: 'advance', rule_applied: 'advance', advance_ttd: 225, open_reduction_ttd: 0 });
    expect(db.lines.get('a1')).toMatchObject({ tutor_amount_ttd: 225, payout_status: 'paid', paid_ttd: 225 });
    expect(db.advanceBalance(ALICE)).toBe(225);

    const next = await payLines(db.repo(), ME, ['a2'], env);
    expect(next.payouts[0]).toMatchObject({ lines_total_ttd: 225, advance_applied_ttd: 225, amount_ttd: 0 });
  });

  it('rule "absorb": iTutor carries it; no advance, next payout is in full', async () => {
    rm.rules.refundAfterPayout = 'absorb';
    await payA1();
    const r = await refundInvoice(rm.deps(), ME, { invoiceId: 'in_1', amount: 263.1, reason: 'Refund after payout' }, env);
    expect(r.refund).toMatchObject({ tutor_effect: 'absorbed', rule_applied: 'absorb', absorbed_ttd: 225, advance_ttd: 0 });
    expect(db.advanceBalance(ALICE)).toBe(0);
    const next = await payLines(db.repo(), ME, ['a2'], env);
    expect(next.payouts[0].amount_ttd).toBe(225);
  });

  it('partly paid line: the open part comes off the line, the paid part follows the rule', async () => {
    const part = await payAmount(db.repo(), ME, { kind: 'part', tutorId: ALICE, amount: 100 }, env);
    await markPayoutsSent(db.repo(), ME, [part.payouts[0].id], TODAY, env);
    const r = await refundInvoice(rm.deps(), ME, { invoiceId: 'in_1', amount: 263.1, reason: 'Full refund' }, env);
    expect(r.refund).toMatchObject({ tutor_effect: 'reduced_and_advance', open_reduction_ttd: 125, advance_ttd: 100 });
    expect(db.lines.get('a1')).toMatchObject({ tutor_amount_ttd: 100, paid_ttd: 100, payout_status: 'paid' });
  });
});

describe('cancel a prepared payout by refunding', () => {
  it('refunds the students it covered instead of reopening the lines', async () => {
    const plan = await payLines(db.repo(), ME, ['a1', 'a2'], env);
    const results = await cancelPayoutByRefunding(rm.deps(), ME, plan.payouts[0].id, 'Tutor left', env);
    expect(results.map((r) => [r.invoiceId, r.amount, r.status])).toEqual([
      ['in_1', 263.1, 'succeeded'],
      ['in_2', 263.1, 'succeeded'],
    ]);
    expect(db.payouts.get(plan.payouts[0].id)!.status).toBe('cancelled');
    for (const id of ['a1', 'a2']) expect(db.lines.get(id)).toMatchObject({ payout_status: 'cancelled', tutor_amount_ttd: 0 });
    expect(rm.refunds.every((r) => r.source === 'payout_cancel' && r.payout_id === plan.payouts[0].id)).toBe(true);
    // Nothing reopened to pay again.
    await expect(payLines(db.repo(), ME, ['a1', 'a2'], env)).rejects.toThrow(PayoutError);
  });

  it('a part payment is refunded only for the part it covered', async () => {
    const part = await payAmount(db.repo(), ME, { kind: 'part', tutorId: ALICE, amount: 112.5 }, env);
    await cancelPayoutByRefunding(rm.deps(), ME, part.payouts[0].id, 'Wrong amount', env);
    expect(rm.stripeCalls).toEqual([{ invoiceId: 'in_1', amountCents: 13155 }]);
    expect(db.lines.get('a1')).toMatchObject({ tutor_amount_ttd: 112.5, allocated_ttd: 0, payout_status: 'scheduled' });
  });

  it('refuses a sent payout', async () => {
    const plan = await payLines(db.repo(), ME, ['a1'], env);
    await markPayoutsSent(db.repo(), ME, [plan.payouts[0].id], TODAY, env);
    await expect(cancelPayoutByRefunding(rm.deps(), ME, plan.payouts[0].id, 'late', env)).rejects.toThrow(/Only a prepared payout/);
    expect(rm.stripeCalls).toHaveLength(0);
  });
});

describe('holds', () => {
  it('a hold blocks paying the tutor; the tutor keeps earning', async () => {
    await holdTutor(rm.holds(), ME, ALICE, 'Bank details under review');
    await expect(payLines(db.repo(), ME, ['a1'], env)).rejects.toThrow(/on hold/);
    await expect(payAmount(db.repo(), ME, { kind: 'one_off', tutorId: ALICE, amount: 50 }, env)).rejects.toThrow(/on hold/);
    await expect(payAmount(db.repo(), ME, { kind: 'part', tutorId: ALICE, amount: 50 }, env)).rejects.toThrow(/on hold/);
    expect(db.payouts.size).toBe(0);
    // Still earning: new lines can arrive and stay open.
    db.addLine({ id: 'a3', tutor_id: ALICE, due_date: '2027-02-01', tutor_amount_ttd: 90 });
    expect(db.lines.get('a3')!.payout_status).toBe('scheduled');
    expect(db.activity.at(-1)).toMatchObject({ action: 'hold.on', note: 'Bank details under review' });
  });

  it('a hold needs a reason', async () => {
    await expect(holdTutor(rm.holds(), ME, ALICE, '')).rejects.toThrow(RefundError);
    expect(db.onHold.has(ALICE)).toBe(false);
  });

  it('releasing the hold allows payment again', async () => {
    await holdTutor(rm.holds(), ME, ALICE, 'Checking');
    await releaseHold(rm.holds(), ME, ALICE);
    const plan = await payLines(db.repo(), ME, ['a1'], env);
    expect(plan.payouts[0].amount_ttd).toBe(225);
    expect(db.activity.map((a) => a.action)).toContain('hold.release');
  });
});

describe('effect text', () => {
  it('says what happened to the tutor money', () => {
    expect(describeTutorEffect({ effect: 'line_removed', open_reduction_ttd: 225 })).toContain('open line removed (TT$225.00)');
    expect(describeTutorEffect({ effect: 'advance', advance_ttd: 50 })).toContain('TT$50.00 taken off their next payout');
    expect(describeTutorEffect({ effect: 'absorbed', absorbed_ttd: 50 })).toContain('iTutor absorbed TT$50.00');
  });

  it('nothing can be refunded on an invoice the student paid nothing for', () => {
    expect(() => planRefund({
      line: {
        id: 'x', tutor_id: ALICE, student_id: null, class_name: null, stripe_invoice_id: 'in_x',
        student_paid_ttd: 0, class_price_ttd: 0, tutor_amount_ttd: 0, allocated_ttd: 0, paid_ttd: 0,
        payout_status: 'scheduled', refund_reduction_ttd: 0,
      },
      amount: 1,
      alreadyRefunded: 0,
      priorTutorShares: 0,
      rule: 'advance',
    })).toThrow(RefundError);
  });
});

import { buildLineDraft, sumTutorDiscountCents } from '@/lib/finance/stripeSync';
import { activityType, describeActivity } from '@/lib/finance/activityLabels';

describe('who carries a student discount', () => {
  const ctx = { rates: [], settings: new Map() };
  const base = { invoiceId: 'in', subscriptionId: 's', paidAtIso: '2026-12-02T12:00:00Z', amountPaidCents: 20000, priceBase: 250, subscriptionBase: null, tutorId: null, ctx };

  it('iTutor (default): the tutor still gets the full class price', () => {
    expect(buildLineDraft({ ...base, tutorDiscountTtd: 0 }).tutor_amount_ttd).toBe(250);
  });

  it('tutor: the discount comes off the class price, but company credits never do', () => {
    const cents = sumTutorDiscountCents([
      { amount: 5000, discount: { source: { coupon: { metadata: { kind: 'promo' } } } } },
      { amount: 3000, discount: { source: { coupon: { metadata: { kind: 'itutor_credits' } } } } },
    ]);
    expect(cents).toBe(5000);
    expect(buildLineDraft({ ...base, tutorDiscountTtd: cents / 100 }).class_price_ttd).toBe(200);
  });
});

describe('activity log wording', () => {
  it('groups actions by type and says what happened', () => {
    expect(activityType('payout.mark_sent')).toBe('payouts');
    expect(activityType('hold.on')).toBe('payouts');
    expect(activityType('refund.create')).toBe('refunds');
    expect(activityType('finance.unlock')).toBe('access');
    expect(activityType('stripe.sync')).toBe('sync');
    expect(describeActivity({ action: 'refund.create', after: { amount_ttd: 50 }, subject: 'Alice' })).toBe('Refunded TT$50.00 for Alice');
    expect(describeActivity({ action: 'commission.standard_set', before: { rate_percent: 0 }, after: { rate_percent: 10, effective_from: '2027-01-01' } })).toBe(
      'Standard commission 0% → 10% from 2027-01-01'
    );
  });
});
