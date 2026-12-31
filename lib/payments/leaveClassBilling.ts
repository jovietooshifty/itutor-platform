// Stops Stripe billing when a student leaves a class.
//
// Leaving used to change only our database (enrolment CANCELLED or
// cancel_at_period_end) and never told Stripe, so the subscription kept
// running — and charging — until the cancel_at set at signup (often years
// away). This is the one place that tells Stripe.
//
//   mode 'now'         cancel the subscription immediately (no proration,
//                      no final invoice): no further charges.
//   mode 'period_end'  cancel at the end of the period already paid for
//                      (cancel_at = min_period_end, replacing any later
//                      cancel_at from signup): no further charges, access to
//                      the end of the paid month.
//
// Success is reported only when Stripe's response confirms it. A subscription
// that is already cancelled counts as success, so a retry is always safe.

import type Stripe from 'stripe';

export type StopBillingMode = 'now' | 'period_end';

export type StopBillingResult =
  | { ok: true; subscriptionId: string; status: string; cancelAt: number | null; alreadyStopped: boolean }
  | { ok: false; subscriptionId: string; error: string };

const ENDED = new Set(['canceled', 'incomplete_expired']);

function periodEnd(sub: Stripe.Subscription): number | null {
  const item = sub.items?.data?.[0] as any;
  return (item?.current_period_end ?? (sub as any).current_period_end ?? null) as number | null;
}

/** True when Stripe will not charge this subscription again. */
export function billingStopped(sub: Pick<Stripe.Subscription, 'status' | 'cancel_at' | 'cancel_at_period_end' | 'items'>): boolean {
  if (ENDED.has(sub.status)) return true;
  if (sub.cancel_at_period_end) return true;
  const end = periodEnd(sub as Stripe.Subscription);
  return sub.cancel_at != null && end != null && sub.cancel_at <= end;
}

export async function stopSubscriptionBilling(
  stripe: Stripe,
  subscriptionId: string,
  mode: StopBillingMode
): Promise<StopBillingResult> {
  try {
    const current = await stripe.subscriptions.retrieve(subscriptionId);
    if (ENDED.has(current.status)) {
      return { ok: true, subscriptionId, status: current.status, cancelAt: current.cancel_at ?? null, alreadyStopped: true };
    }

    // An unpaid first invoice (incomplete) has no period to keep: cancel now.
    if (mode === 'now' || current.status === 'incomplete') {
      const cancelled = await stripe.subscriptions.cancel(subscriptionId, { invoice_now: false, prorate: false });
      if (!ENDED.has(cancelled.status)) {
        return { ok: false, subscriptionId, error: `Stripe did not confirm the cancellation (status ${cancelled.status}).` };
      }
      return { ok: true, subscriptionId, status: cancelled.status, cancelAt: cancelled.cancel_at ?? null, alreadyStopped: false };
    }

    if (billingStopped(current)) {
      return { ok: true, subscriptionId, status: current.status, cancelAt: current.cancel_at ?? null, alreadyStopped: true };
    }

    const updated = await stripe.subscriptions.update(subscriptionId, {
      cancel_at: 'min_period_end',
      proration_behavior: 'none',
      // A paused subscription would never reach its period end.
      ...(current.pause_collection ? { pause_collection: '' as any } : {}),
    });
    if (!billingStopped(updated)) {
      return { ok: false, subscriptionId, error: 'Stripe did not confirm that payments will stop.' };
    }
    return { ok: true, subscriptionId, status: updated.status, cancelAt: updated.cancel_at ?? null, alreadyStopped: false };
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Stripe request failed';
    // Stripe has no such subscription: there is nothing that can charge.
    if (isMissing(e)) {
      return { ok: true, subscriptionId, status: 'missing', cancelAt: null, alreadyStopped: true };
    }
    // A second request (double click, two tabs) may have stopped it first:
    // look again before reporting failure.
    try {
      const again = await stripe.subscriptions.retrieve(subscriptionId);
      if (ENDED.has(again.status) || (mode === 'period_end' && billingStopped(again))) {
        return { ok: true, subscriptionId, status: again.status, cancelAt: again.cancel_at ?? null, alreadyStopped: true };
      }
    } catch (e2) {
      if (isMissing(e2)) {
        return { ok: true, subscriptionId, status: 'missing', cancelAt: null, alreadyStopped: true };
      }
    }
    return { ok: false, subscriptionId, error: message };
  }
}

function isMissing(e: unknown): boolean {
  const err = e as { code?: string; message?: string } | null;
  return err?.code === 'resource_missing' || /no such subscription/i.test(err?.message ?? '');
}
