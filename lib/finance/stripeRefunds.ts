// Refunds made directly in Stripe (dashboard or API), mirrored into Finance
// (new). Server only, TEST mode only.
//
// - Refunds Finance (new) made itself carry metadata.finance_refund_id and are
//   already recorded: skipped here.
// - Anything else is recorded once (stripe_refund_id is unique) with
//   source 'stripe' and an activity log entry 'refund.stripe_dashboard'.
// - The tutor's money is never changed automatically: the refund is marked
//   "needs review" and shows in Exceptions for a person to settle.
// - A later status change (pending → succeeded / failed) updates the row.

import { randomUUID } from 'crypto';
import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getStripeClient } from '@/lib/payments/stripeClient';
import { roundTtd } from './money';
import type { RefundRecord, RefundStatus } from './refundService';

type Admin = SupabaseClient<any, 'public', any>;

export const STRIPE_REFUND_ACTION = 'refund.stripe_dashboard';

export function stripeRefundStatus(s: string | null | undefined): RefundStatus {
  if (s === 'succeeded') return 'succeeded';
  if (s === 'failed' || s === 'canceled') return 'failed';
  return 'pending';
}

const REASON: Record<string, string> = {
  duplicate: 'duplicate',
  fraudulent: 'fraudulent',
  requested_by_customer: 'requested by customer',
  expired_uncaptured_charge: 'expired uncaptured charge',
};

/** The record for a refund made in Stripe. Pure (tested). */
export function buildStripeRefundRecord(args: {
  id: string;
  refund: { id: string; amount: number; status: string | null; reason: string | null; failure_reason?: string | null; created: number };
  invoiceId: string;
  line: { id: string; tutor_id: string | null; student_id: string | null; class_name: string | null; currency: string } | null;
}): RefundRecord {
  const status = stripeRefundStatus(args.refund.status);
  const amount = roundTtd(args.refund.amount / 100);
  const why = args.refund.reason ? REASON[args.refund.reason] ?? args.refund.reason : 'no reason given';
  return {
    refund: {
      id: args.id,
      stripe_refund_id: args.refund.id,
      stripe_invoice_id: args.invoiceId,
      line_id: args.line?.id ?? null,
      payout_id: null,
      student_id: args.line?.student_id ?? null,
      tutor_id: args.line?.tutor_id ?? null,
      class_name: args.line?.class_name ?? null,
      amount_ttd: amount,
      reason: `Refunded directly in Stripe (${why})`,
      status,
      failure_message: status === 'failed' ? args.refund.failure_reason ?? 'Refund failed in Stripe' : null,
      source: 'stripe',
      tutor_effect: status === 'failed' ? 'none' : 'needs_review',
      rule_applied: null,
      tutor_currency: args.line?.currency === 'USD' ? 'USD' : 'TTD',
      tutor_share: 0,
      open_reduction: 0,
      advance_amount: 0,
      absorbed_amount: 0,
      note: status === 'failed' ? null : 'Made in Stripe, not Finance (new): the tutor’s money was not adjusted. Settle it from Exceptions.',
    },
    line: null,
    activity: [
      {
        action: STRIPE_REFUND_ACTION,
        entity_type: 'refund',
        entity_id: args.id,
        after: {
          stripe_refund_id: args.refund.id,
          invoice: args.invoiceId,
          amount_ttd: amount,
          status,
          tutor_id: args.line?.tutor_id ?? null,
          refunded_in_stripe_at: new Date(args.refund.created * 1000).toISOString(),
        },
        note: why,
      },
    ],
  };
}

async function invoiceForRefund(stripe: Stripe, refund: Stripe.Refund): Promise<string | null> {
  const pi = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id;
  if (!pi) return null;
  try {
    const list = await stripe.invoicePayments.list({ payment: { type: 'payment_intent', payment_intent: pi }, limit: 1 });
    const inv = list.data[0]?.invoice;
    return typeof inv === 'string' ? inv : (inv as any)?.id ?? null;
  } catch {
    return null;
  }
}

export type StripeRefundResult = 'recorded' | 'updated' | 'exists' | 'ours' | 'not_subscription' | 'skipped_live';

export async function recordStripeRefund(admin: Admin, refund: Stripe.Refund): Promise<StripeRefundResult> {
  if ((refund as any).livemode) return 'skipped_live';

  const { data: existing } = await admin
    .from('fin_refunds')
    .select('id, status, line_id, amount_ttd')
    .eq('stripe_refund_id', refund.id)
    .maybeSingle();
  if (existing) {
    const status = stripeRefundStatus(refund.status);
    if (status === (existing as any).status) return 'exists';
    await admin
      .from('fin_refunds')
      .update({ status, failure_message: status === 'failed' ? (refund as any).failure_reason ?? 'Refund failed in Stripe' : null })
      .eq('id', (existing as any).id);
    // A refund that failed after all no longer counts as student money refunded.
    if (status === 'failed' && (existing as any).line_id) {
      const { data: l } = await admin.from('fin_payment_lines').select('refunded_ttd').eq('id', (existing as any).line_id).maybeSingle();
      if (l) {
        await admin
          .from('fin_payment_lines')
          .update({ refunded_ttd: Math.max(0, roundTtd(Number((l as any).refunded_ttd) - Number((existing as any).amount_ttd))) })
          .eq('id', (existing as any).line_id);
      }
    }
    await admin.from('fin_activity_log').insert({
      actor_email: 'Stripe',
      action: 'refund.status',
      entity_type: 'refund',
      entity_id: (existing as any).id,
      before: { status: (existing as any).status },
      after: { status, stripe_refund_id: refund.id },
    });
    return 'updated';
  }

  // Made by Finance (new) itself: already recorded (or being recorded now).
  if (refund.metadata?.finance_refund_id) return 'ours';

  const stripe = getStripeClient();
  const invoiceId = await invoiceForRefund(stripe, refund);
  if (!invoiceId) return 'not_subscription';

  const { data: line } = await admin
    .from('fin_payment_lines')
    .select('id, tutor_id, student_id, class_name, currency')
    .eq('stripe_invoice_id', invoiceId)
    .maybeSingle();

  const record = buildStripeRefundRecord({
    id: randomUUID(),
    refund: {
      id: refund.id,
      amount: refund.amount,
      status: refund.status,
      reason: refund.reason,
      failure_reason: (refund as any).failure_reason ?? null,
      created: refund.created,
    },
    invoiceId,
    line: (line as any) ?? null,
  });
  const { error } = await admin.rpc('fin_record_refund', { p: record, p_actor_id: null, p_actor_email: 'Stripe' });
  if (error) {
    // Recorded meanwhile by another delivery: fine.
    if (/duplicate|unique/i.test(error.message)) return 'exists';
    throw new Error(`Could not record Stripe refund ${refund.id}: ${error.message}`);
  }
  return 'recorded';
}

/** Every refund for a charge (charge.refunded events). */
export async function recordRefundsForCharge(admin: Admin, chargeId: string) {
  const stripe = getStripeClient();
  for await (const r of stripe.refunds.list({ charge: chargeId, limit: 100 })) {
    await recordStripeRefund(admin, r);
  }
}
