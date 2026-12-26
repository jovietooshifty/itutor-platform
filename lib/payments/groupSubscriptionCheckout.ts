// The group-subscription checkout, once, for both people who can start one.
//
// This was the body of POST /api/groups/[groupId]/subscribe, which used
// auth.uid() as the student, the Stripe customer and the schedule-conflict
// subject all at the same time. That is correct only while the payer and the
// student are the same person. A parent paying for a child needs the student and
// the customer to differ, and nothing else about the flow to change.
//
// It is extracted rather than copied deliberately. The fourteen steps below carry
// the seat reservation, the waitlist, the capacity arithmetic, the promotion
// selection and the cancel_at rounding — a second implementation would start
// identical and drift, and the way it would drift is a parent paying full price
// where a student got the early-bird rate, or a parent holding a seat the
// capacity check does not count.
//
// WHAT THE CALLER MUST GET RIGHT
//   studentId   who attends, and whose schedule is checked for clashes
//   payerId     whose Stripe customer is charged; equal to studentId for students
//   payerEmail  the payer's, because Stripe emails the receipt to the card holder
//
// Authorization is NOT done here. Each route proves its own right to act — the
// student route by session identity, the parent route by parent_child_links —
// because those are different proofs and collapsing them into a flag is how one
// of them ends up unchecked.

import Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getStripeClient, ttdToCents } from '@/lib/payments/stripeClient';
import {
  ensureStripeCustomer,
  ensureGroupPrice,
  endDateToCancelAt,
} from '@/lib/payments/stripeSubscriptions';
import { calculateGrossAmountForProvider } from '@/lib/payments/grossUp';
import {
  createPendingSubscriptionPayment,
  expireSubscriptionPayment,
} from '@/lib/services/subscriptionPayments';
import type { SeatType } from '@/lib/utils/seatCapacity';
import { checkCapacity, joinWaitlist, loadCheckoutContext } from '@/lib/payments/groupEnrollmentEligibility';
import { releaseStaleSecureSpotHold, type ReleaseHoldOutcome } from '@/lib/payments/staleSecureSpotHold';
import { cancelIncompleteSubscription } from '@/lib/credits/stripeCoupon';
import { track } from '@/lib/analytics/track';
import { PRODUCT_EVENTS } from '@/lib/analytics/events';
import { performGroupJoin } from '@/lib/server/classJoinRequests';
import { basePriceOf, stripeDurationFor, type PromotionRow } from '@/lib/promotions/pricing';
import {
  COUPON_MESSAGES,
  normaliseCouponCode,
  redeemPromotion,
  reserveCoupon,
  resolvePromotion,
  type CouponStatus,
} from '@/lib/promotions/resolve';
import type { CheckoutContext } from '@/lib/payments/groupEnrollmentEligibility';
import { createCourseFeeCheckout } from '@/lib/payments/courseFeeCheckout';

const SEAT_RESERVATION_MS = 30 * 60 * 1000; // 30 minutes

export type CheckoutOutcome =
  | { ok: true; status: 201 | 202; body: Record<string, unknown> }
  | { ok: false; status: number; body: Record<string, unknown> };

export async function createGroupSubscriptionCheckout(params: {
  admin: SupabaseClient;
  groupId: string;
  /** Who attends. Their schedule is the one checked for clashes. */
  studentId: string;
  /** Who pays. Equal to studentId when a student subscribes for themself. */
  payerId: string;
  /** The payer's email — Stripe sends the receipt here. */
  payerEmail: string | null | undefined;
  /**
   * Which kind of seat is being bought. Omitted means 'online', which is what
   * every enrolment before migration 242 was and the only thing an online-only
   * class can offer — so the default is history rather than a guess.
   */
  seatType?: SeatType | null;
  /**
   * A class coupon's code, from the share link (?coupon=). Considered only
   * when supplied; a code that cannot be used refuses the checkout (409
   * coupon_unavailable) rather than quietly charging full price.
   */
  couponCode?: string | null;
}): Promise<CheckoutOutcome> {
  // Credits never touch a new subscription: they pay for a whole month or a
  // whole renewal only, and a subscription's first invoice must be a real
  // card payment (lib/credits/quote.ts).
  const { admin, groupId, studentId, payerId, payerEmail, seatType } = params;

  // A crash course (pricing_model 'ONE_TIME') is paid once, never by
  // subscription. Handed off here so the student and parent subscribe routes —
  // and every client that calls them — buy it without a separate endpoint.
  // A failed read falls through to the monthly checkout, which refuses a
  // ONE_TIME class in loadCheckoutContext anyway.
  {
    const { data: model } = await admin
      .from('groups')
      .select('pricing_model')
      .eq('id', groupId)
      .maybeSingle();
    if ((model as { pricing_model?: string | null } | null)?.pricing_model === 'ONE_TIME') {
      return createCourseFeeCheckout(params);
    }
  }

  const now = new Date();

  // Steps 2–8 — the class, the student's right to join it, and a seat — are
  // shared with the one-month credit purchase: lib/payments/groupEnrollmentEligibility.ts.
  let loaded = await loadCheckoutContext({ admin, groupId, studentId, seatType });

  // A LAPSED secure-spot hold is abandoned, not in progress, and is released
  // here. Step 7b used to refuse on the status alone and tell the student to
  // "let it expire", but nothing ever expired it — and once the class starts,
  // the secure-spot route that could resume it is closed as well, so the
  // student was locked out until someone edited the database. Releasing it is
  // not converting it: the unpaid intent is cancelled, the row is CANCELLED,
  // and the student starts a fresh subscription they chose on this screen.
  //
  // Done out here rather than inside loadCheckoutContext because that module
  // only reads, and because a one-month credit purchase should still refuse
  // rather than cancel a reservation the student is holding. The refusal is
  // caught, the hold released, and the checks re-run from the top so the
  // released row is read back as CANCELLED.
  if (!loaded.ok && loaded.body.reason === 'secure_spot_hold_open') {
    const holdId = loaded.body.enrollment_id as string;
    let outcome: ReleaseHoldOutcome;
    try {
      outcome = await releaseStaleSecureSpotHold(admin, holdId, now);
    } catch (releaseErr) {
      console.error('[subscribe] could not release stale secure-spot hold:', releaseErr);
      outcome = { released: false, reason: 'stripe_unavailable' };
    }

    if (!outcome.released && outcome.reason !== 'not_a_hold') {
      const error =
        outcome.reason === 'still_open'
          ? 'You started reserving this class a few minutes ago. Finish that payment, or try again in a few minutes.'
          : outcome.reason === 'payment_in_flight'
            ? 'Your earlier payment for this class is still being processed. Please check back in a few minutes.'
            : 'We could not clear your earlier reservation for this class. Please try again shortly.';
      return { ok: false as const, status: 409, body: {
        ...loaded.body,
        error,
        hold_state: outcome.reason,
      } };
    }

    // Released, or it stopped being a hold under us — a payment for this
    // hold's OWN intent landed between the read and the release attempt, or
    // another process cancelled it. Either way the row has moved, so the
    // checks are re-run: an enrolment that is now live is reported as such by
    // step 6 or 7, rather than left to the Step 10 insert's unique-index
    // 23505 and a raw constraint-violation detail.
    loaded = await loadCheckoutContext({ admin, groupId, studentId, seatType });
  }

  // The class needs the tutor's approval and this student has not asked yet.
  // Pressing the button IS the ask: raise the join request (pending roster row,
  // tutor's in-app notice and email) instead of refusing. Nothing is charged —
  // once the tutor approves, the same button runs this checkout again and the
  // approval check passes. The parent route shares this function, so a parent
  // enrolling a child gets the same request, on the child's behalf.
  if (!loaded.ok && loaded.body.reason === 'join_request_required') {
    const joined = await performGroupJoin(admin, {
      groupId,
      studentId,
      ...(payerId !== studentId ? { onBehalfOf: payerId, seatSource: 'parent_enrol' as const } : {}),
    });
    if (!joined.ok) {
      console.error('[subscribe] could not raise join request:', joined.reason);
      return { ok: false as const, status: 400, body: { error: 'Could not send your request. Please try again.' } };
    }
    return { ok: true as const, status: 202, body: {
      join_requested: true,
      status: joined.status,
      already_pending: joined.alreadyMember,
    } };
  }

  if (!loaded.ok) return loaded;
  const { ctx } = loaded;
  const { group, requestedSeat } = ctx;
  // A held month being converted to monthly billing: a secured spot paid up
  // front, or a month bought with credits. The row is reused, and its first
  // paid period starts when the held month ends.
  const continuingFromSecured = ctx.continuingFromSecured || ctx.continuingFromCreditMonth;
  let enrollmentId: string | null = ctx.enrollmentId;
  const isReusingEnrollment = ctx.isReusingEnrollment;

  // Step 8: Capacity check (only for new enrollments). A full class offers the
  // waitlist.
  const capacity = await checkCapacity(admin, ctx, groupId, now);
  if (!capacity.ok) {
    if ('full' in capacity) return joinWaitlist(admin, groupId, studentId);
    return capacity;
  }

  // Step 9: Which discount applies — lib/promotions/resolve, the same resolver
  // the class page's price quote uses, so the family is charged what they were
  // shown. The cheapest applicable discount wins; a code coupon is considered
  // only when its code was supplied.
  const basePrice = basePriceOf(group);
  let promotionData: {
    promotionId: string | null;
    promotionKind: string | null;
    originalPrice: number;
    discountPercent: number | null;
    discountedPrice: number;
    /** NULL = every payment. */
    durationMonths: number | null;
    promotionAppliedAt: string | null;
    promotionDurationDaysSnapshot: number | null;
    promotionExpiresAt: string | null;
  } = {
    promotionId: null,
    promotionKind: null,
    originalPrice: basePrice,
    discountPercent: null,
    discountedPrice: basePrice,
    durationMonths: null,
    promotionAppliedAt: null,
    promotionDurationDaysSnapshot: null,
    promotionExpiresAt: null,
  };

  // A student coming back to finish a held seat ("Complete payment") is quoted
  // the same promotion a first-time checkout would get. A SECURED row converting
  // to monthly is not: that place was bought under secure-spot terms.
  const couponCode = normaliseCouponCode(params.couponCode);
  let appliedPromotionRow: PromotionRow | null = null;
  if (!continuingFromSecured) {
    const resolution = await resolvePromotion({
      admin,
      groupId,
      studentId,
      basePrice,
      couponCode,
      excludeEnrollmentId: enrollmentId,
      now,
    });

    // A supplied coupon that cannot be used is refused out loud rather than
    // silently charging full price the family was not expecting. The page
    // clears the code, and pressing again checks out without it.
    if (resolution.coupon && !['applied', 'not_better'].includes(resolution.coupon.status)) {
      const status = resolution.coupon.status as Exclude<CouponStatus, 'applied'>;
      return { ok: false as const, status: 409, body: {
        error: `${COUPON_MESSAGES[status]} Press again to continue at the normal price.`,
        reason: 'coupon_unavailable',
        coupon_status: status,
      } };
    }

    const best = resolution.best;
    if (best) {
      // A code coupon holds one of its uses for as long as the seat is held,
      // so two families cannot both take the last one. The use is counted when
      // the payment succeeds (redeem_group_promotion).
      if (best.promo.kind === 'coupon') {
        const refused = await reserveCoupon(
          admin,
          best.promo.id,
          studentId,
          new Date(now.getTime() + SEAT_RESERVATION_MS).toISOString()
        );
        if (refused) {
          const status = refused === 'applied' ? 'not_found' : refused;
          return { ok: false as const, status: 409, body: {
            error: `${COUPON_MESSAGES[status as Exclude<CouponStatus, 'applied'>]} Press again to continue at the normal price.`,
            reason: 'coupon_unavailable',
            coupon_status: status,
          } };
        }
      }

      let promoExpiresAt: string | null = null;
      if (best.promo.duration_days) {
        const expiryDate = new Date(now);
        expiryDate.setDate(expiryDate.getDate() + best.promo.duration_days);
        promoExpiresAt = expiryDate.toISOString();
      }
      appliedPromotionRow = best.promo;
      promotionData = {
        promotionId: best.promo.id,
        promotionKind: String(best.promo.kind),
        originalPrice: basePrice,
        discountPercent: best.discountPercent,
        discountedPrice: best.price,
        durationMonths: best.durationMonths,
        promotionAppliedAt: now.toISOString(),
        promotionDurationDaysSnapshot: best.promo.duration_days ?? null,
        promotionExpiresAt: promoExpiresAt,
      };
    }
  }
  // The applied row, for the early-bird auto-deactivation after Step 10.
  const promotions: PromotionRow[] = appliedPromotionRow ? [appliedPromotionRow] : [];

  const finalPrice = promotionData.discountedPrice;

  // A free scholarship never reaches Stripe: the processing-fee gross-up turns
  // a TT$0 base into a TT$2.12 charge. The place is written directly instead.
  // Only "every payment" can be free — a free first month followed by paid
  // months would need a card the family never entered (refused at creation;
  // refused here too in case a row was written some other way).
  if (finalPrice <= 0) {
    if (promotionData.durationMonths !== null || !promotionData.promotionId) {
      return { ok: false as const, status: 409, body: {
        error: 'This price cannot be checked out online. Please ask the tutor to check the scholarship.',
        reason: 'free_price_with_duration',
      } };
    }
    return enrolFree({
      admin, ctx, groupId, studentId, payerId,
      promotionId: promotionData.promotionId,
      originalPrice: basePrice,
      now,
    });
  }
  const pendingExpiresAt = new Date(now.getTime() + SEAT_RESERVATION_MS).toISOString();

  // Step 10: Create or reuse group_enrollments row
  if (!isReusingEnrollment) {
    const enrolmentRow: Record<string, unknown> = {
        group_id: groupId,
        student_id: studentId,
        enrollment_type: 'SUBSCRIPTION',
        status: 'PENDING_PAYMENT',
        payment_status: 'PENDING',
        plan_price_ttd: finalPrice,
        original_price_ttd: promotionData.originalPrice,
        discount_percent: promotionData.discountPercent,
        discounted_price_ttd: promotionData.discountPercent ? finalPrice : null,
        promotion_id: promotionData.promotionId,
        promotion_applied_at: promotionData.promotionAppliedAt,
        promotion_duration_days_snapshot: promotionData.promotionDurationDaysSnapshot,
        promotion_expires_at: promotionData.promotionExpiresAt,
        // NULL when the student pays for themself (migration 230).
        payer_id: payerId === studentId ? null : payerId,
        // What they BOUGHT (migration 242) — not what they attend, which is
        // per-occurrence and may legitimately differ week to week. This is the
        // column seatCounts splits on, so an unwritten value would make a
        // physical seat invisible to the capacity gate above.
        seat_type: requestedSeat,
        current_period_start: null,
        current_period_end: null,
        next_payment_due_at: null,
        grace_period_ends_at: null,
        grace_period_days_snapshot: null,
        cancel_at_period_end: false,
        pending_payment_expires_at: pendingExpiresAt,
        reminder_count: 0,
        last_reminder_sent_at: null,
    };

    // TOLERANT OF A DATABASE WITHOUT 242. `seat_type` is the only key in this
    // row that might not exist as a column, and a missing column rejects the
    // WHOLE insert — which here would mean nobody can enrol in any class on any
    // environment that has not run the migration. Retried once without it, with
    // a log that names the migration, rather than turning a schema gap into a
    // total enrolment outage.
    let newEnrollment: { id: string } | null = null;
    let enrollErr: any = null;
    {
      const first = await admin
        .from('group_enrollments')
        .insert(enrolmentRow)
        .select('id')
        .single();

      if (!first.error) {
        newEnrollment = first.data as { id: string };
      } else {
        const missingSeatType =
          String(first.error.code) === 'PGRST204' ||
          String(first.error.code) === '42703' ||
          /seat_type/i.test(first.error.message ?? '');

        if (!missingSeatType) {
          enrollErr = first.error;
        } else {
          console.warn(
            '[subscribe] group_enrollments.seat_type absent — is migration 242 applied? ' +
              'Retrying without it; the seat kind will not be recorded.'
          );
          // Refuse rather than silently sell a physical seat the database cannot
          // record: seatCounts would never see it, so the room could oversell
          // without limit. An online seat is safe to record as before, because
          // that is what every row on such a database already is.
          if (requestedSeat === 'physical') {
            return {
              ok: false as const,
              status: 503,
              body: { error: 'In-person enrolment is not available yet. Please try online.' },
            };
          }
          const { seat_type: _dropped, ...withoutSeat } = enrolmentRow;
          const second = await admin
            .from('group_enrollments')
            .insert(withoutSeat)
            .select('id')
            .single();
          if (second.error) enrollErr = second.error;
          else newEnrollment = second.data as { id: string };
        }
      }
    }

    if (enrollErr || !newEnrollment) {
      // 23505 on the (student_id, group_id) unique index: something made this
      // student's SUBSCRIPTION row live between the checks above and this
      // insert (a concurrent payment confirming, a double-submitted request).
      // Reported as a 409 the student can act on, not a 500 with a raw
      // Postgres detail string glued onto it.
      if (String((enrollErr as any)?.code) === '23505') {
        console.warn('[subscribe] enrollment insert raced a concurrent enrolment/checkout:', enrollErr);
        return { ok: false as const, status: 409, body: {
          error: 'You already have a place or a checkout in progress for this class. Refresh the page to see it.',
          reason: 'already_enrolled',
        } };
      }
      console.error('[subscribe] Failed to create enrollment:', enrollErr);
      const detail = enrollErr ? (enrollErr.message || enrollErr.code || JSON.stringify(enrollErr)) : 'no row returned';
      return { ok: false as const, status: 500, body: { error: 'Failed to create enrollment', detail } };
    }
    enrollmentId = newEnrollment.id;
  } else if (continuingFromSecured) {
    // A SECURED row keeps its price until this payment actually succeeds —
    // activate_subscription syncs it then (migration 264).
    await admin
      .from('group_enrollments')
      .update({ pending_payment_expires_at: pendingExpiresAt })
      .eq('id', enrollmentId);
  } else {
    // A retried checkout is re-quoted above: the class price or its promotion
    // can change between the attempt that created this row and this one, and
    // every "Active — TT$X/mo" display reads plan_price_ttd.
    await admin
      .from('group_enrollments')
      .update({
        pending_payment_expires_at: pendingExpiresAt,
        plan_price_ttd: finalPrice,
        original_price_ttd: promotionData.originalPrice,
        discount_percent: promotionData.discountPercent,
        discounted_price_ttd: promotionData.discountPercent ? finalPrice : null,
        promotion_id: promotionData.promotionId,
        promotion_applied_at: promotionData.promotionAppliedAt,
        promotion_duration_days_snapshot: promotionData.promotionDurationDaysSnapshot,
        promotion_expires_at: promotionData.promotionExpiresAt,
      })
      .eq('id', enrollmentId);
  }

  // Auto-deactivate early-bird promotion if cap is now reached
  if (promotionData.promotionId) {
    const appliedPromo = promotions?.find((p: any) => p.id === promotionData.promotionId);
    if (appliedPromo?.kind === 'early-bird' && appliedPromo.student_cap) {
      const { count: newUsedCount } = await admin
        .from('group_enrollments')
        .select('id', { count: 'exact', head: true })
        .eq('promotion_id', promotionData.promotionId)
        .neq('status', 'ACTIVATION_FAILED');
      if ((newUsedCount ?? 0) >= appliedPromo.student_cap) {
        await admin
          .from('group_promotions')
          .update({ active: false })
          .eq('id', promotionData.promotionId);
      }
    }
  }

  // Step 11: group_members is created by activate_subscription after payment
  // completes. Do NOT create it here — doing so would grant access before
  // payment is confirmed and leave a stale member row if checkout is abandoned.

  // Step 12: Create pending subscription_payments row
  // If reusing enrollment, expire the previous pending payment row first.
  //
  // Its Stripe subscription is cancelled first when still incomplete: a stale
  // tab could otherwise pay that superseded invoice, and invoice.paid would
  // find no enrolment pointing at it — money taken, nothing recorded.
  if (isReusingEnrollment) {
    const { data: oldPayment } = await admin
      .from('subscription_payments')
      .select('id, stripe_subscription_id')
      .eq('enrollment_id', enrollmentId!)
      .eq('status', 'PENDING')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (oldPayment) {
      if (oldPayment.stripe_subscription_id && process.env.STRIPE_SECRET_KEY) {
        await cancelIncompleteSubscription(getStripeClient(), oldPayment.stripe_subscription_id);
      }
      await expireSubscriptionPayment(admin as any, oldPayment.id);
    }
  }

  const paymentRow = await createPendingSubscriptionPayment(admin as any, {
    enrollmentId: enrollmentId!,
    groupId,
    studentId,
    payerId,
    type: 'subscription_initial',
    amountTtd: finalPrice,
    originalAmountTtd: promotionData.originalPrice,
    discountPercent: promotionData.discountPercent,
    promotionId: promotionData.promotionId,
  });

  // Update enrollment with checkout_expires_at matching the payment row
  await admin
    .from('subscription_payments')
    .update({ checkout_expires_at: pendingExpiresAt })
    .eq('id', paymentRow.id);

  // Step 13: Create the Stripe Subscription and its first invoice.
  const { grossAmount: grossFinalPrice, processingFee: subFee } =
    calculateGrossAmountForProvider(finalPrice, 'stripe');
  // What the class costs on the card — the promotion price when there is one.
  const amountCents = ttdToCents(grossFinalPrice);

  const customerEmail = payerEmail;

  if (!customerEmail) {
    return { ok: false as const, status: 400, body: { error: 'Your account is missing an email address' } };
  }

  // Native Stripe Subscription: Stripe owns the cycle from here on —
  // it charges each month, retries failures and runs its own dunning.
  // Our process-subscriptions cron must therefore SKIP this enrollment,
  // which is what billing_provider='stripe' below signals.
  let subscription: Stripe.Subscription;
  const stripe = getStripeClient();
  try {
    const customerId = await ensureStripeCustomer(admin, payerId);
    const priceId = await ensureGroupPrice(admin, group as any);
    const cancelAt = endDateToCancelAt((group as any).end_date);

    // The recurring Price is the class's FULL price, shared by every
    // subscriber, so a promotion has to reach Stripe as a discount — without
    // one Stripe billed full price while checkout quoted and recorded the
    // discount. Sized against the Price's real unit_amount (a cached Price may
    // predate a fee-schedule change) so the invoice lands on amountCents
    // exactly. How many invoices it covers is the teacher's choice
    // (price_duration_months): 'once' = first payment only, 'repeating' = the
    // first N months, 'forever' = every payment. After a once/repeating
    // coupon runs out Stripe bills the Price's full amount; the renewal
    // webhook recognises that total from full_total_cents below.
    const price = await stripe.prices.retrieve(priceId);
    const unitCents = price.unit_amount ?? 0;
    // What every renewal will cost: the Price less any promotion. Stored on
    // the subscription so invoice.paid can tell a normal renewal from one
    // that was discounted by something it does not know about.
    let recurringCents = unitCents;
    const discounts: Array<{ coupon: string }> = [];
    if (promotionData.promotionId) {
      const amountOff = unitCents - amountCents;
      if (amountOff > 0) {
        const coupon = await stripe.coupons.create(
          {
            amount_off: amountOff,
            currency: 'ttd',
            ...stripeDurationFor(promotionData.durationMonths),
            max_redemptions: 1,
            name: `${promotionData.discountPercent}% off`,
            metadata: {
              group_id: groupId,
              promotion_id: promotionData.promotionId,
              payment_id: paymentRow.id,
            },
          },
          { idempotencyKey: `promo-coupon-${paymentRow.id}` }
        );
        discounts.push({ coupon: coupon.id });
        recurringCents = unitCents - amountOff;
      }
    }

    subscription = await stripe.subscriptions.create(
      {
        customer: customerId,
        items: [{ price: priceId }],
        ...(discounts.length ? { discounts } : {}),
        // Don't activate until the first invoice is actually paid; the
        // enrollment stays PENDING_PAYMENT until the webhook says so.
        payment_behavior: 'default_incomplete',
        // Card only (13 Dec): no Stripe Link / US bank promo on a TT$ charge.
        payment_settings: { save_default_payment_method: 'on_subscription', payment_method_types: ['card'] },
        // NOT 'latest_invoice.payment_intent' — Stripe removed
        // Invoice.payment_intent in recent API versions (we pin
        // 2026-07-29.dahlia). That expand is accepted silently but
        // yields nothing, so the client secret came back undefined and
        // every subscribe attempt fell into the 502 below.
        // confirmation_secret is the replacement.
        expand: ['latest_invoice.confirmation_secret'],
        // Stops billing when the class ends, without a cron to cancel it.
        // The timestamp is rounded up to a whole-month boundary — see
        // endDateToCancelAt — because a mid-period cancel_at makes Stripe
        // bill a fraction of the month.
        ...(cancelAt ? { cancel_at: cancelAt } : {}),
        // Tutors are paid by the month, never a part month. Belt and braces
        // with the boundary rounding above: this switches off the proration
        // Stripe would otherwise create when a cancel lands inside a period.
        proration_behavior: 'none',
        // Stripe has no concept of "which class/tutor" — these are what
        // the webhook and the (deferred) pause/resume work key off.
        metadata: {
          kind: 'group_subscription',
          group_id: groupId,
          tutor_id: group.tutor_id,
          student_id: studentId,
          enrollment_id: enrollmentId!,
          payment_id: paymentRow.id,
          base_amount_ttd: String(finalPrice),
          recurring_total_cents: String(recurringCents),
          // What a renewal costs once a limited discount has run out — the
          // undiscounted Price — and the base the tutor is paid from then.
          full_total_cents: String(unitCents),
          full_base_amount_ttd: String(promotionData.originalPrice),
          ...(promotionData.promotionId
            ? { discount_months: promotionData.durationMonths === null ? 'every' : String(promotionData.durationMonths) }
            : {}),
        },
      },
      { idempotencyKey: `subscribe-${paymentRow.id}` }
    );
  } catch (err) {
    const isApiError = err instanceof Stripe.errors.StripeError;
    console.error(
      '[subscribe] Stripe subscriptions.create failed:',
      isApiError ? { type: err.type, code: err.code, message: err.message } : err
    );
    return { ok: false as const, status: 502, body: { error: 'Failed to create checkout session' } };
  }

  const latestInvoice = subscription.latest_invoice as Stripe.Invoice | null;
  const clientSecret = (latestInvoice as any)?.confirmation_secret?.client_secret as
    | string
    | undefined;

  if (!clientSecret) {
    console.error(
      '[subscribe] Subscription created without a payable invoice',
      {
        subscription: subscription.id,
        status: subscription.status,
        invoice: latestInvoice?.id,
      }
    );
    // Cancel it so a stale tab cannot pay it later.
    await cancelIncompleteSubscription(stripe, subscription.id);
    return { ok: false as const, status: 502, body: { error: 'Failed to create checkout session' } };
  }

  // A client secret is `pi_XXX_secret_YYY`, so the PaymentIntent id is the
  // part before `_secret_`. Derived rather than fetched: Invoice no longer
  // exposes payment_intent, and this saves a round-trip.
  const intentId = clientSecret.split('_secret_')[0];

  await admin
    .from('subscription_payments')
    .update({
      stripe_payment_intent_id: intentId,
      stripe_subscription_id: subscription.id,
      stripe_invoice_id: latestInvoice?.id ?? null,
      charged_processing_fee_ttd: subFee,
    })
    .eq('id', paymentRow.id);

  // Mark the enrollment Stripe-billed so the self-managed dunning cron
  // leaves it alone. Set BEFORE the student pays: if they abandon
  // checkout the enrollment is still PENDING_PAYMENT and gets expired by
  // the normal seat-reservation task, which doesn't consult this flag.
  //
  // Except a month bought with credits being continued: it is ACTIVE, and
  // stays billed 'credits' until this first invoice is paid — so if the
  // student abandons this checkout, the credit month still ends on time
  // (process-subscriptions completes 'credits' enrolments) instead of
  // turning into a Stripe enrolment Stripe will never bill.
  await admin
    .from('group_enrollments')
    .update({
      stripe_subscription_id: subscription.id,
      ...(ctx.continuingFromCreditMonth || ctx.continuingFromLegacy
        ? {}
        : { billing_provider: 'stripe' }),
    })
    .eq('id', enrollmentId!);

  // ── enrolment_started ──
  // Instrumented in this shared helper rather than in the two routes that call
  // it, so the student path and the parent-enrols-a-child path are counted by
  // the same line. Two call sites would drift, and a funnel that silently omits
  // parent enrolments would be worse than one that omits them visibly.
  //
  // Emitted here, at the end, because everything above can still refuse the
  // enrolment — full class, schedule clash, waitlist, Stripe failure. Those are
  // not abandoned checkouts and must not be counted as ones.
  //
  // Attributed to the STUDENT, matching `paid` (which uses sp.student_id): the
  // funnel follows the learner through, even when a parent holds the card.
  await track(
    PRODUCT_EVENTS.ENROLMENT_STARTED,
    { group_id: groupId },
    { userId: studentId }
  );

  // Step 14: Return the client secret. The enrollment stays PENDING_PAYMENT
  // until the webhook confirms — the client never activates it from
  // confirmPayment's result.
  return {
    ok: true as const,
    status: 201 as const,
    body: {
      checkout_url: `/payments/checkout?pi=${intentId}`,
      client_secret: clientSecret,
      payment_intent_id: intentId,
      enrollment_id: enrollmentId,
      payment_id: paymentRow.id,
      amount: finalPrice,
      processing_fee: subFee,
      total: grossFinalPrice,
      currency: 'TTD',
    },
  };
}

/**
 * A scholarship priced at TT$0 for every payment: the place is written as
 * ACTIVE straight away, with no Stripe objects and no payment row.
 *
 *   payment_status 'FREE', billing_provider 'scholarship' (migration 301)
 *   next_payment_due_at NULL, so the process-subscriptions cron never
 *   reminds, graces or suspends it; current_period_end NULL, so it does not
 *   lapse. Cancelling sets an end date (cancel route), and the cron's task 1
 *   then finishes it.
 *
 * Capacity was already checked by the caller (Step 8).
 */
async function enrolFree(p: {
  admin: SupabaseClient;
  ctx: CheckoutContext;
  groupId: string;
  studentId: string;
  payerId: string;
  promotionId: string;
  originalPrice: number;
  now: Date;
}): Promise<CheckoutOutcome> {
  const { admin, ctx, groupId, studentId, payerId, promotionId, originalPrice, now } = p;
  const nowIso = now.toISOString();
  const state: Record<string, unknown> = {
    status: 'ACTIVE',
    payment_status: 'FREE',
    billing_provider: 'scholarship',
    plan_price_ttd: 0,
    original_price_ttd: originalPrice,
    discount_percent: 100,
    discounted_price_ttd: 0,
    promotion_id: promotionId,
    promotion_applied_at: nowIso,
    promotion_duration_days_snapshot: null,
    promotion_expires_at: null,
    current_period_start: nowIso,
    current_period_end: null,
    next_payment_due_at: null,
    grace_period_ends_at: null,
    expires_at: null,
    pending_payment_expires_at: null,
    cancel_at_period_end: false,
    reminder_count: 0,
    last_reminder_sent_at: null,
    payer_id: payerId === studentId ? null : payerId,
  };

  let enrollmentId: string | null = ctx.enrollmentId;
  let writeErr: any = null;

  if (ctx.isReusingEnrollment && enrollmentId) {
    // An unfinished card checkout for this class is superseded: cancel its
    // Stripe subscription so a stale tab cannot pay it, and expire its row.
    const { data: oldPayment } = await admin
      .from('subscription_payments')
      .select('id, stripe_subscription_id')
      .eq('enrollment_id', enrollmentId)
      .eq('status', 'PENDING')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (oldPayment) {
      if (oldPayment.stripe_subscription_id && process.env.STRIPE_SECRET_KEY) {
        await cancelIncompleteSubscription(getStripeClient(), oldPayment.stripe_subscription_id);
      }
      await expireSubscriptionPayment(admin as any, oldPayment.id);
    }
    const { error } = await admin
      .from('group_enrollments')
      .update({ ...state, stripe_subscription_id: null })
      .eq('id', enrollmentId);
    writeErr = error;
  } else {
    const base = {
      group_id: groupId,
      student_id: studentId,
      enrollment_type: 'SUBSCRIPTION',
      ...state,
    };
    let res = await admin
      .from('group_enrollments')
      .insert({ ...base, seat_type: ctx.requestedSeat })
      .select('id')
      .single();
    // Same tolerance as Step 10 for a database without migration 242.
    if (res.error && ctx.requestedSeat !== 'physical' && /seat_type/i.test(res.error.message ?? '')) {
      res = await admin.from('group_enrollments').insert(base).select('id').single();
    }
    writeErr = res.error;
    if (!res.error) enrollmentId = (res.data as { id: string }).id;
  }

  if (writeErr || !enrollmentId) {
    if (String(writeErr?.code) === '23505') {
      return { ok: false as const, status: 409, body: {
        error: 'You already have a place or a checkout in progress for this class. Refresh the page to see it.',
        reason: 'already_enrolled',
      } };
    }
    // 23514: billing_provider 'scholarship' needs migration 301.
    console.error('[subscribe] free scholarship enrolment failed (is migration 301 applied?):', writeErr);
    return { ok: false as const, status: 503, body: {
      error: 'Free places are not available yet. Please ask the tutor.',
      reason: 'free_enrolment_unavailable',
    } };
  }

  await admin
    .from('group_members')
    .upsert(
      { group_id: groupId, user_id: studentId, status: 'approved' },
      { onConflict: 'group_id,user_id', ignoreDuplicates: false }
    );

  await redeemPromotion(admin, { promotionId, studentId });

  const tutorId = ctx.group?.tutor_id as string | undefined;
  if (tutorId) {
    const { error: ne } = await admin.from('notifications').insert({
      user_id: tutorId,
      type: 'new_class_member',
      title: 'A student joined on a scholarship',
      message: `A student joined "${ctx.group?.name ?? 'your class'}" on the free scholarship you gave them.`,
      link: `/tutor/classes/${groupId}`,
      group_id: groupId,
      metadata: { enrollment_id: enrollmentId, student_id: studentId, promotion_id: promotionId },
    });
    if (ne) console.warn('[subscribe] tutor notice for free scholarship failed:', ne);
  }

  return {
    ok: true as const,
    status: 201 as const,
    body: {
      free: true,
      enrolled: true,
      enrollment_id: enrollmentId,
      amount: 0,
      processing_fee: 0,
      total: 0,
      currency: 'TTD',
    },
  };
}
