// Reflect a Stripe refund of a GROUP payment on its subscription_payments row.
//
// Before this, only the admin refund routes set subscription_payments.status
// to REFUNDED. A refund made in the Stripe Dashboard left the row PAID, so
// every report built on it — the paid-join record (migration 311), the growth
// dashboard, the payments overview — kept counting money that was returned.
//
// Status only. It does not cancel the enrollment, reverse a payout or touch
// credits (creditsForRefundedCharge does those), and an out-of-band refund is
// logged for an admin to reconcile, the same as the 1:1 path. Never throws.

import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';

export async function markGroupPaymentRefunded(
  admin: SupabaseClient,
  charge: Stripe.Charge
): Promise<{ id: string; status: string } | null> {
  try {
    const intentId =
      typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id ?? null;

    let query = admin
      .from('subscription_payments')
      .select('id, status')
      .in('status', ['PAID', 'PARTIALLY_REFUNDED'])
      .limit(1);
    query = intentId
      ? query.or(`stripe_payment_intent_id.eq.${intentId},stripe_charge_id.eq.${charge.id}`)
      : query.eq('stripe_charge_id', charge.id);
    const { data: rows, error: findErr } = await query;
    if (findErr) {
      console.error('[groupRefund] lookup failed:', findErr.message);
      return null;
    }
    const row = rows?.[0];
    if (!row) return null;

    const full = charge.amount_refunded >= charge.amount;
    const status = full ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    if (row.status === status) return { id: row.id, status };

    const { error } = await admin
      .from('subscription_payments')
      .update({ status, ...(full ? { refunded_at: new Date().toISOString() } : {}) })
      .eq('id', row.id)
      .in('status', ['PAID', 'PARTIALLY_REFUNDED']);
    if (error) {
      console.error('[groupRefund] update failed:', error.message);
      return null;
    }
    console.warn(
      `[groupRefund] subscription payment ${row.id} marked ${status} from Stripe charge ${charge.id}; ` +
        'enrollment and payout are unchanged and need an admin to reconcile'
    );
    return { id: row.id, status };
  } catch (err) {
    console.error('[groupRefund] failed:', err);
    return null;
  }
}
