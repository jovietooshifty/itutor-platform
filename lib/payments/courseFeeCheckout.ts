// Crash-course checkout: the one-time fee for a ONE_TIME class (migration 285).
//
// One price for the whole course, paid once when the student joins, never
// charged again. So this is a single Stripe PaymentIntent — not a Stripe
// Subscription — modelled on the secure-spot and credit-month checkouts:
//
//   group_enrollments     SUBSCRIPTION row (so every roster, capacity and
//                         "my classes" query that already filters on it sees
//                         the student), billing_provider 'one_time', which the
//                         self-billing cron never reminds, graces or suspends.
//   subscription_payments one 'course_fee' row, PENDING until the webhook.
//   PaymentIntent         metadata.kind 'course_fee'; the webhook routes it
//                         through handleSubscriptionPayment, which activates
//                         the enrolment with access until the course's end
//                         date (end of day, Trinidad).
//
// Reached through createGroupSubscriptionCheckout, which hands every ONE_TIME
// class here — so the student and the parent "subscribe" routes, and every
// client that calls them, buy a crash course without knowing the difference.
//
// DELIBERATE DIFFERENCES FROM THE MONTHLY CHECKOUT
//   * No promotions: they discount monthly subscriptions (and are being
//     reworked on another branch). A crash course is quoted its own price.
//   * No credits: credits pay for months (lib/credits/quote.ts). Not offered
//     on a crash course in this version.
//   * A full class is refused, not waitlisted — a waitlist offer leads back to
//     a checkout the student may reach after the course has ended.
//   * The fee is grossed up for the Stripe fee exactly as secure spot does
//     (base > 0 is guaranteed by isCourseGroup), and commission is charged on
//     the base price, as everywhere else.
//
// The tutor's share is held until the course ends (migration 286), and a
// course cancelled or a student removed before then is refunded in full
// (lib/payments/courseFeeRefund.ts).

import Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getStripeClient, ttdToCents } from '@/lib/payments/stripeClient';
import { ensureStripeCustomer } from '@/lib/payments/stripeSubscriptions';
import { calculateGrossAmountForProvider } from '@/lib/payments/grossUp';
import { courseFeeTtd } from '@/lib/payments/groupPricing';
import { checkCapacity, loadCheckoutContext } from '@/lib/payments/groupEnrollmentEligibility';
import {
  createPendingSubscriptionPayment,
  expireSubscriptionPayment,
} from '@/lib/services/subscriptionPayments';
import { cancelIncompleteSubscription } from '@/lib/credits/stripeCoupon';
import { performGroupJoin } from '@/lib/server/classJoinRequests';
import { track } from '@/lib/analytics/track';
import { PRODUCT_EVENTS } from '@/lib/analytics/events';
import type { SeatType } from '@/lib/utils/seatCapacity';

const CHECKOUT_WINDOW_MS = 30 * 60 * 1000;

export type CourseFeeOutcome =
  | { ok: true; status: 201 | 202; body: Record<string, unknown> }
  | { ok: false; status: number; body: Record<string, unknown> };

export async function createCourseFeeCheckout(params: {
  admin: SupabaseClient;
  groupId: string;
  /** Who attends. */
  studentId: string;
  /** Whose card is charged. Equal to studentId for a student paying for themself. */
  payerId: string;
  payerEmail: string | null | undefined;
  seatType?: SeatType | null;
}): Promise<CourseFeeOutcome> {
  const { admin, groupId, studentId, payerId, payerEmail, seatType } = params;

  const loaded = await loadCheckoutContext({ admin, groupId, studentId, seatType, product: 'course' });

  // Approval-first class: pressing the button IS the request, exactly as in
  // the monthly checkout. Nothing is charged until the tutor approves.
  if (!loaded.ok && loaded.body.reason === 'join_request_required') {
    const joined = await performGroupJoin(admin, {
      groupId,
      studentId,
      ...(payerId !== studentId ? { onBehalfOf: payerId, seatSource: 'parent_enrol' as const } : {}),
    });
    if (!joined.ok) {
      console.error('[course-fee] could not raise join request:', joined.reason);
      return { ok: false, status: 400, body: { error: 'Could not send your request. Please try again.' } };
    }
    return {
      ok: true,
      status: 202,
      body: { join_requested: true, status: joined.status, already_pending: joined.alreadyMember },
    };
  }
  if (!loaded.ok) return loaded;
  const { ctx } = loaded;
  const { group } = ctx;

  // Already in: a paid course, a secured spot or a credit month. None of these
  // is converted into a course fee — that would charge for a seat they hold.
  if (ctx.activeEnrollment) {
    return {
      ok: false,
      status: 409,
      body: {
        error: 'You already have a place in this class.',
        reason: 'already_enrolled',
        enrollment_id: ctx.activeEnrollment.id,
      },
    };
  }

  if (!payerEmail) {
    return { ok: false, status: 400, body: { error: 'Your account is missing an email address' } };
  }

  const base = courseFeeTtd(group);
  // isCourseGroup (checked in loadCheckoutContext) guarantees this; the guard
  // stays because the gross-up adds a fixed fee and must never run on zero.
  if (!(base > 0)) {
    return { ok: false, status: 400, body: { error: 'This course does not have a price yet.' } };
  }

  // ── An unfinished checkout for this class ──────────────────────────────
  // The unique index over (student_id, group_id) means the row has to be
  // reused, never duplicated. Whatever it was opened for (this course, or a
  // monthly attempt before the tutor switched the model), its unpaid payment
  // objects are retired first so a stale tab cannot pay against them.
  let enrollmentId: string | null = ctx.enrollmentId;
  if (ctx.pendingEnrollment) {
    const { data: stale } = await admin
      .from('subscription_payments')
      .select('id, stripe_subscription_id, stripe_payment_intent_id')
      .eq('enrollment_id', ctx.pendingEnrollment.id)
      .eq('status', 'PENDING');
    for (const p of stale ?? []) {
      if (process.env.STRIPE_SECRET_KEY) {
        const stripe = getStripeClient();
        if ((p as any).stripe_subscription_id) {
          await cancelIncompleteSubscription(stripe, (p as any).stripe_subscription_id);
        }
        if ((p as any).stripe_payment_intent_id) {
          try {
            await stripe.paymentIntents.cancel((p as any).stripe_payment_intent_id, {
              cancellation_reason: 'abandoned',
            });
          } catch (err) {
            // Already paid, cancelled or gone. The webhook stays the only
            // writer of a successful payment.
            console.warn('[course-fee] could not cancel superseded intent', (p as any).stripe_payment_intent_id, err);
          }
        }
      }
      await expireSubscriptionPayment(admin, (p as any).id);
    }
  }

  const capacity = await checkCapacity(admin, ctx, groupId);
  if (!capacity.ok) {
    if ('full' in capacity) {
      return { ok: false, status: 409, body: { error: 'This course is full.', reason: 'class_full' } };
    }
    return capacity;
  }

  const fees = calculateGrossAmountForProvider(base, 'stripe');
  const pendingExpiresAt = new Date(Date.now() + CHECKOUT_WINDOW_MS).toISOString();

  const enrolmentFields = {
    status: 'PENDING_PAYMENT',
    payment_status: 'PENDING',
    plan_price_ttd: base,
    original_price_ttd: base,
    discount_percent: null,
    discounted_price_ttd: null,
    promotion_id: null,
    payer_id: payerId === studentId ? null : payerId,
    seat_type: ctx.requestedSeat,
    // Paid once. process-subscriptions skips 'one_time' in every reminder,
    // grace and suspension task, and completes the enrolment when the course
    // ends.
    billing_provider: 'one_time',
    cancel_at_period_end: false,
    pending_payment_expires_at: pendingExpiresAt,
    reminder_count: 0,
  };

  if (enrollmentId) {
    const { error } = await admin
      .from('group_enrollments')
      .update({ ...enrolmentFields, updated_at: new Date().toISOString() })
      .eq('id', enrollmentId);
    if (error) {
      console.error('[course-fee] enrolment refresh failed:', error);
      return { ok: false, status: 500, body: { error: 'Could not start the checkout' } };
    }
  } else {
    const { data: inserted, error } = await admin
      .from('group_enrollments')
      .insert({ group_id: groupId, student_id: studentId, enrollment_type: 'SUBSCRIPTION', ...enrolmentFields })
      .select('id')
      .single();
    if (error || !inserted) {
      console.error('[course-fee] enrolment insert failed:', error);
      return { ok: false, status: 500, body: { error: 'Could not start the checkout' } };
    }
    enrollmentId = inserted.id as string;
  }

  let paymentId: string;
  try {
    const payment = await createPendingSubscriptionPayment(admin, {
      enrollmentId: enrollmentId!,
      groupId,
      studentId,
      payerId,
      type: 'course_fee',
      amountTtd: base,
      originalAmountTtd: base,
    });
    paymentId = payment.id;
  } catch (err) {
    console.error('[course-fee] payment row failed:', err);
    await cancelEnrollment(admin, enrollmentId!, 'checkout_failed');
    return { ok: false, status: 500, body: { error: 'Could not start the checkout' } };
  }

  // Best-effort: the column arrives with migration 268. The webhook does not
  // need it; receipts read it to show the processing fee.
  await admin
    .from('subscription_payments')
    .update({ charged_processing_fee_ttd: fees.processingFee, payment_method: 'card' })
    .eq('id', paymentId)
    .then(({ error }) => {
      if (error) console.warn('[course-fee] could not record processing fee:', error.message);
    });

  await track(PRODUCT_EVENTS.ENROLMENT_STARTED, { group_id: groupId }, { userId: studentId });

  if (!process.env.STRIPE_SECRET_KEY) {
    await expireSubscriptionPayment(admin, paymentId);
    await cancelEnrollment(admin, enrollmentId!, 'checkout_failed');
    return { ok: false, status: 503, body: { error: 'Card payments are not available on this environment' } };
  }

  try {
    const stripe = getStripeClient();
    const customerId = await ensureStripeCustomer(admin as any, payerId);
    const intent = await stripe.paymentIntents.create(
      {
        amount: ttdToCents(fees.grossAmount),
        currency: 'ttd',
        customer: customerId,
        description: `Crash course — ${group.name ?? 'class'} (one-time payment)`,
        payment_method_types: ['card'], // card only (13 Dec): no Stripe Link / US bank promo on a TT$ charge
        metadata: {
          // The webhook routes 'course_fee' through handleSubscriptionPayment.
          kind: 'course_fee',
          enrollment_id: enrollmentId!,
          group_id: groupId,
          student_id: studentId,
          payer_id: payerId === studentId ? '' : payerId,
          payment_id: paymentId,
          base_amount_ttd: String(base),
          processing_fee_ttd: String(fees.processingFee),
          course_end_date: String(group.end_date ?? ''),
        },
      },
      // Keyed on the payment, so a resumed checkout (new payment row) gets a
      // new intent rather than a replayed-key error.
      { idempotencyKey: `course-fee-${paymentId}` }
    );

    // Before the redirect: the checkout page and the status route find this
    // payment by its PaymentIntent id.
    await admin
      .from('subscription_payments')
      .update({ stripe_payment_intent_id: intent.id })
      .eq('id', paymentId);

    return {
      ok: true,
      status: 201,
      body: {
        completed: false,
        one_time: true,
        checkout_url: `/payments/checkout?pi=${intent.id}`,
        client_secret: intent.client_secret,
        payment_intent_id: intent.id,
        enrollment_id: enrollmentId,
        payment_id: paymentId,
        amount: base,
        processing_fee: fees.processingFee,
        total: fees.grossAmount,
        fee_breakdown: fees.breakdown,
        currency: 'TTD',
        course_end_date: group.end_date ?? null,
      },
    };
  } catch (err) {
    const isApiError = err instanceof Stripe.errors.StripeError;
    console.error(
      '[course-fee] PaymentIntent failed:',
      isApiError ? { type: err.type, code: err.code, message: err.message } : err
    );
    await expireSubscriptionPayment(admin, paymentId);
    await cancelEnrollment(admin, enrollmentId!, 'checkout_failed');
    return { ok: false, status: 502, body: { error: 'Failed to create checkout session' } };
  }
}

async function cancelEnrollment(admin: SupabaseClient, enrollmentId: string, reason: string) {
  await admin
    .from('group_enrollments')
    .update({
      status: 'CANCELLED',
      removal_reason: reason,
      pending_payment_expires_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', enrollmentId)
    .eq('status', 'PENDING_PAYMENT');
}
