import { describe, expect, it } from 'vitest';
import { STRIPE_REFUND_ACTION, buildStripeRefundRecord, stripeRefundStatus } from '@/lib/finance/stripeRefunds';
import { subscriptionTone } from '@/lib/finance/status';
import { activityType, describeActivity } from '@/lib/finance/activityLabels';

describe('refunds made directly in Stripe', () => {
  const refund = { id: 're_123', amount: 26310, status: 'succeeded', reason: 'requested_by_customer', created: 1_797_000_000 };
  const line = { id: 'line-1', tutor_id: 'tutor-1', student_id: 'student-1', class_name: 'Maths', currency: 'USD' };

  it('are recorded as made in Stripe, with an activity entry, without touching the tutor’s money', () => {
    const r = buildStripeRefundRecord({ id: 'fin-1', refund, invoiceId: 'in_9', line });
    expect(r.refund).toMatchObject({
      stripe_refund_id: 're_123',
      stripe_invoice_id: 'in_9',
      line_id: 'line-1',
      amount_ttd: 263.1,
      status: 'succeeded',
      source: 'stripe',
      tutor_effect: 'needs_review',
      tutor_currency: 'USD',
      tutor_share: 0,
      advance_amount: 0,
    });
    expect(r.refund.reason).toBe('Refunded directly in Stripe (requested by customer)');
    expect(r.line).toBeNull();
    expect(r.activity).toHaveLength(1);
    expect(r.activity[0]).toMatchObject({ action: STRIPE_REFUND_ACTION, entity_type: 'refund', entity_id: 'fin-1' });
    expect(r.activity[0].after).toMatchObject({ stripe_refund_id: 're_123', amount_ttd: 263.1 });
  });

  it('a failed Stripe refund needs no review', () => {
    const r = buildStripeRefundRecord({ id: 'fin-2', refund: { ...refund, status: 'failed', failure_reason: 'lost_or_stolen_card' }, invoiceId: 'in_9', line: null });
    expect(r.refund).toMatchObject({ status: 'failed', tutor_effect: 'none', failure_message: 'lost_or_stolen_card', line_id: null, tutor_currency: 'TTD' });
  });

  it('maps Stripe refund statuses', () => {
    expect(stripeRefundStatus('succeeded')).toBe('succeeded');
    expect(stripeRefundStatus('pending')).toBe('pending');
    expect(stripeRefundStatus('requires_action')).toBe('pending');
    expect(stripeRefundStatus('failed')).toBe('failed');
    expect(stripeRefundStatus('canceled')).toBe('failed');
  });

  it('shows in the activity log under Refunds', () => {
    expect(activityType(STRIPE_REFUND_ACTION)).toBe('refunds');
    expect(describeActivity({ action: STRIPE_REFUND_ACTION, after: { amount_ttd: 50 }, subject: 'Tina' })).toBe(
      'Refunded TT$50.00 directly in Stripe for Tina (tutor’s money not adjusted)'
    );
  });
});

describe('subscription whose last payment was refunded', () => {
  const now = Date.parse('2026-12-22T16:00:00Z');
  const base = { status: 'active', cancel_at_period_end: false, current_period_end: '2027-01-30T00:00:00Z' };

  it('is red', () => {
    expect(subscriptionTone({ ...base, last_payment_refunded: 'full' }, now)).toEqual({ tone: 'red', label: 'Last payment refunded' });
    expect(subscriptionTone({ ...base, last_payment_refunded: 'part' }, now)).toEqual({ tone: 'red', label: 'Last payment part refunded' });
  });

  it('even when it would otherwise be amber or ending', () => {
    expect(subscriptionTone({ ...base, current_period_end: '2026-12-24T00:00:00Z', last_payment_refunded: 'full' }, now).tone).toBe('red');
    expect(subscriptionTone({ ...base, cancel_at_period_end: true, last_payment_refunded: 'full' }, now).tone).toBe('red');
  });

  it('is not red when nothing was refunded', () => {
    expect(subscriptionTone({ ...base, last_payment_refunded: null }, now).tone).toBe('blue');
  });
});
