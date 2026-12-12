// Refunding a crash-course fee (migration 285).
//
// THE RULE (stated in the PR for the founder to confirm): a crash course is
// refunded IN FULL, automatically, when the tutor ends a student's place
// before the course has ended —
//   * the tutor removes the student from the class, or
//   * the tutor archives (cancels) the course.
// The refund is the whole charge on the card, processing fee included, back to
// the card that paid (the parent's, when a parent paid). After the course's end
// date nothing is refunded automatically: the course was delivered.
//
// A student who LEAVES on their own is not refunded automatically; they keep
// access until the course ends. Anything else goes through an admin.
//
// What a refund does, in order:
//   1. Stripe refund of the PaymentIntent (idempotent per payment row).
//   2. The payment row → REFUNDED; the enrolment → CANCELLED / REFUNDED.
//   3. The tutor's held payout_ledger row → 'reversed', and the amount comes
//      off tutor_balances.pending_ttd. The fee is held until the course ends
//      (migration 286), so before the end date it is always still 'owed'.
//      A row an admin has put on hold (admin_hold) is left for the admin.
//   4. Credit effects (a referral reward the payment earned is clawed back) —
//      lib/credits/refunds.ts, idempotent with the charge.refunded webhook.
//   5. The payer is told.
//
// Never throws: one card that refuses a refund must not stop the rest of a
// class being refunded or block the archive the tutor asked for. A failed
// Stripe refund leaves the payment PAID and the ledger row owed, and opens a
// 'refund_required' exception for an admin.

import type { SupabaseClient } from '@supabase/supabase-js';
import { getStripeClient } from '@/lib/payments/stripeClient';
import { courseHasEnded } from '@/lib/payments/groupPricing';
import { onSubscriptionPaymentRefunded } from '@/lib/credits/refunds';

export type CourseRefundReason = 'tutor_removed' | 'course_cancelled';

export interface CourseRefundResult {
  /** A crash-course enrolment with a paid fee was found. */
  applicable: boolean;
  /** Money went back to the card. */
  refunded: boolean;
  amountTtd: number;
  error?: string;
}

const LIVE = ['ACTIVE', 'GRACE', 'SUSPENDED'];

/**
 * Refund one crash-course enrolment and close it. Does NOT touch
 * group_members — the caller (removal / archive) owns the roster.
 */
export async function refundCourseFee(
  admin: SupabaseClient,
  params: { enrollmentId: string; reason: CourseRefundReason; groupName?: string | null }
): Promise<CourseRefundResult> {
  const none: CourseRefundResult = { applicable: false, refunded: false, amountTtd: 0 };
  try {
    const { data: enrolment } = await admin
      .from('group_enrollments')
      .select('id, group_id, student_id, payer_id, status, billing_provider')
      .eq('id', params.enrollmentId)
      .maybeSingle();
    if (!enrolment || (enrolment as any).billing_provider !== 'one_time') return none;
    if (!LIVE.includes(String((enrolment as any).status))) return none;

    // After the course has ended it was delivered: no automatic refund.
    const { data: course } = await admin
      .from('groups')
      .select('end_date')
      .eq('id', (enrolment as any).group_id)
      .maybeSingle();
    if (courseHasEnded((course as any)?.end_date ?? null)) return none;

    const { data: payment } = await admin
      .from('subscription_payments')
      .select('id, amount_ttd, tutor_payout_ttd, stripe_payment_intent_id, payer_id, student_id')
      .eq('enrollment_id', params.enrollmentId)
      .eq('type', 'course_fee')
      .eq('status', 'PAID')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const amount = Number((payment as any)?.amount_ttd ?? 0);
    const nowIso = new Date().toISOString();

    // ── 1. The money ────────────────────────────────────────────────────
    let refunded = false;
    let stripeError: string | undefined;
    const pi = (payment as any)?.stripe_payment_intent_id as string | null | undefined;
    if (payment && pi) {
      try {
        await getStripeClient().refunds.create(
          { payment_intent: pi },
          { idempotencyKey: `course-refund-${(payment as any).id}` }
        );
        refunded = true;
      } catch (err) {
        stripeError = (err as Error)?.message ?? 'stripe_refund_failed';
        console.error('[course-refund] Stripe refund failed — needs manual attention', {
          paymentId: (payment as any).id,
          paymentIntentId: pi,
          error: stripeError,
        });
      }
    }

    // ── 2. The rows ─────────────────────────────────────────────────────
    await admin
      .from('group_enrollments')
      .update({
        status: 'CANCELLED',
        payment_status: refunded ? 'REFUNDED' : (payment ? 'PAID' : 'FREE'),
        cancelled_at: nowIso,
        cancel_at_period_end: false,
        removal_reason: params.reason,
        updated_at: nowIso,
      })
      .eq('id', params.enrollmentId);

    if (!payment) {
      return { applicable: true, refunded: false, amountTtd: 0 };
    }

    if (!refunded) {
      await admin.from('subscription_payment_exceptions').insert({
        subscription_payment_id: (payment as any).id,
        enrollment_id: params.enrollmentId,
        group_id: (enrolment as any).group_id,
        student_id: (enrolment as any).student_id,
        exception_type: 'refund_required',
        status: 'open',
        error_message: `Crash-course fee refund (${params.reason}) failed: ${stripeError ?? 'no payment intent on the row'}. Refund by hand and reverse the payout ledger row.`,
      }).then(({ error }) => {
        if (error) console.warn('[course-refund] exception insert failed:', error.message);
      });
      return { applicable: true, refunded: false, amountTtd: amount, error: stripeError ?? 'no_payment_intent' };
    }

    await admin
      .from('subscription_payments')
      .update({ status: 'REFUNDED' })
      .eq('id', (payment as any).id);
    // Separate and best-effort: refunded_at is not on every environment.
    await admin
      .from('subscription_payments')
      .update({ refunded_at: nowIso })
      .eq('id', (payment as any).id)
      .then(({ error }) => {
        if (error) console.warn('[course-refund] refunded_at not recorded:', error.message);
      });

    // ── 3. The tutor's held share ───────────────────────────────────────
    const { data: reversed } = await admin
      .from('payout_ledger')
      .update({ status: 'reversed', updated_at: nowIso })
      .eq('subscription_payment_id', (payment as any).id)
      .eq('status', 'owed')
      .select('tutor_id, amount_ttd');
    for (const row of (reversed ?? []) as Array<{ tutor_id: string; amount_ttd: number }>) {
      const { data: bal } = await admin
        .from('tutor_balances')
        .select('pending_ttd')
        .eq('tutor_id', row.tutor_id)
        .maybeSingle();
      if (bal) {
        await admin
          .from('tutor_balances')
          .update({
            pending_ttd: Math.max(0, Number((bal as any).pending_ttd ?? 0) - Number(row.amount_ttd ?? 0)),
            last_updated: nowIso,
          })
          .eq('tutor_id', row.tutor_id);
      }
    }

    // ── 4. Credit effects (referral clawback) ───────────────────────────
    await onSubscriptionPaymentRefunded(admin, (payment as any).id, { full: true, source: 'course_fee_refund' });

    // ── 5. Tell whoever paid ────────────────────────────────────────────
    const payerId = (payment as any).payer_id ?? (enrolment as any).payer_id ?? (enrolment as any).student_id;
    const className = params.groupName ?? 'your course';
    const { error: notifyError } = await admin.from('notifications').insert({
      user_id: payerId,
      type: 'course_fee_refunded',
      title: 'Course fee refunded',
      message:
        params.reason === 'course_cancelled'
          ? `"${className}" was cancelled before it ended, so the course fee of TT$${amount.toFixed(2)} has been refunded in full to the original card. It may take 5–10 business days to appear.`
          : `Your place in "${className}" was ended by the tutor before the course finished, so the course fee of TT$${amount.toFixed(2)} has been refunded in full to the original card. It may take 5–10 business days to appear.`,
      group_id: (enrolment as any).group_id,
      metadata: { enrollment_id: params.enrollmentId, subscription_payment_id: (payment as any).id, reason: params.reason },
    });
    if (notifyError) console.warn('[course-refund] notification failed:', notifyError.message);

    return { applicable: true, refunded: true, amountTtd: amount };
  } catch (err) {
    console.error('[course-refund] unexpected failure', params, err);
    return { ...none, error: (err as Error)?.message ?? 'unexpected' };
  }
}

/**
 * Refund every live crash-course enrolment in a class, for an archive or
 * cancellation. Before the course's end date only — after it the course was
 * delivered, and the enrolments are completed instead (process-subscriptions
 * Task 9 would do the same the next morning).
 */
export async function refundCourseFeesForClass(
  admin: SupabaseClient,
  groupId: string
): Promise<{ refunded: number; failed: number; completed: number }> {
  const out = { refunded: 0, failed: 0, completed: 0 };
  try {
    const { data: group } = await admin
      .from('groups')
      .select('name, end_date')
      .eq('id', groupId)
      .maybeSingle();

    const { data: enrolments } = await admin
      .from('group_enrollments')
      .select('id')
      .eq('group_id', groupId)
      .eq('billing_provider', 'one_time')
      .in('status', LIVE);
    if (!enrolments?.length) return out;

    if (courseHasEnded((group as any)?.end_date ?? null)) {
      const nowIso = new Date().toISOString();
      const { data: done } = await admin
        .from('group_enrollments')
        .update({ status: 'COMPLETED', removal_reason: 'course_ended', updated_at: nowIso })
        .in('id', enrolments.map((e: any) => e.id))
        .select('id');
      out.completed = (done ?? []).length;
      return out;
    }

    for (const e of enrolments as Array<{ id: string }>) {
      const r = await refundCourseFee(admin, {
        enrollmentId: e.id,
        reason: 'course_cancelled',
        groupName: (group as any)?.name ?? null,
      });
      if (r.refunded) out.refunded += 1;
      else if (r.applicable && r.amountTtd > 0) out.failed += 1;
    }
    if (out.failed > 0) {
      console.error('[course-refund] some course refunds failed and need manual attention', { groupId, ...out });
    }
  } catch (err) {
    console.error('[course-refund] class refund sweep failed', groupId, err);
  }
  return out;
}
