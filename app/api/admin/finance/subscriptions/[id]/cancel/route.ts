// POST /api/admin/finance/subscriptions/:id/cancel  { mode: 'period_end' | 'now' }
// Cancels in Stripe TEST mode, refreshes the row, logs the change.
//
// Note: the existing webhook also reacts to the cancellation in Stripe
// (customer.subscription.deleted ends the class enrollment), exactly as if the
// student had cancelled. That is the intended effect.

import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { getStripeClient } from '@/lib/payments/stripeClient';
import { LiveModeRefusedError, assertStripeTestMode, syncSubscription } from '@/lib/finance/stripeSync';
import { logFinanceActivity } from '@/lib/finance/activity';
import { readJson } from '@/lib/finance/data';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const body = await readJson(request);
  const mode = body?.mode;
  if (mode !== 'period_end' && mode !== 'now') {
    return NextResponse.json({ error: "mode must be 'period_end' or 'now'" }, { status: 400 });
  }

  try {
    assertStripeTestMode();
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 409 });
  }

  const admin = getServiceClient();
  const { data: row, error } = await admin
    .from('fin_subscriptions')
    .select('id, stripe_subscription_id, status, cancel_at_period_end, current_period_end, livemode')
    .eq('id', params.id)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (row.livemode) return NextResponse.json({ error: new LiveModeRefusedError().message }, { status: 409 });

  const stripe = getStripeClient();
  let updated: Stripe.Subscription;
  try {
    const current = await stripe.subscriptions.retrieve(row.stripe_subscription_id);
    if (current.livemode) throw new LiveModeRefusedError();
    if (current.status === 'canceled') {
      return NextResponse.json({ error: 'This subscription is already cancelled in Stripe' }, { status: 409 });
    }

    if (mode === 'now') {
      updated = await stripe.subscriptions.cancel(current.id);
    } else if (current.cancel_at) {
      // Classes with an end date carry cancel_at, which Stripe does not let
      // sit alongside cancel_at_period_end. Clear it, then end at period end.
      await stripe.subscriptions.update(current.id, { cancel_at: '' as any });
      updated = await stripe.subscriptions.update(current.id, { cancel_at_period_end: true });
    } else {
      updated = await stripe.subscriptions.update(current.id, { cancel_at_period_end: true });
    }
  } catch (err) {
    const status = err instanceof LiveModeRefusedError ? 409 : 502;
    const message =
      err instanceof Stripe.errors.StripeError ? `Stripe: ${err.message}` : (err as Error).message;
    return NextResponse.json({ error: message }, { status });
  }

  await syncSubscription(admin, updated);
  await logFinanceActivity(admin, gate.actor, {
    action: 'subscription.cancel',
    entityType: 'subscription',
    entityId: row.id,
    before: {
      status: row.status,
      cancel_at_period_end: row.cancel_at_period_end,
      current_period_end: row.current_period_end,
    },
    after: {
      mode,
      status: updated.status,
      cancel_at_period_end: updated.cancel_at_period_end,
      stripe_subscription_id: updated.id,
    },
  });

  return NextResponse.json({ ok: true, status: updated.status, cancel_at_period_end: updated.cancel_at_period_end });
}
