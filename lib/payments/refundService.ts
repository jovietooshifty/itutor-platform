// =====================================================
// REFUND SERVICE
// =====================================================
// One function consumed by every refund-issuing route:
//   - Admin manual refund          → /api/admin/payments/[id]/refund
//   - Booking cancellation refund  → /api/bookings/[id]/cancel
//   - Admin no-show resolution     → /api/admin/noshow/[id]/resolve
//
// Owns:
//   1. Pre-flight: load payment, validate cumulative refund stays
//      within the original charge, block if the matching
//      payout_ledger row has advanced past 'owed'.
//   2. Record what is owed as a credit liability. No money is sent back to
//      a card here.
//   3. Mark the payment refunded and apply the session/ledger side-effects
//      through apply_refund_side_effects(jsonb).
//
// Out of scope: building the cancellation_events / noshow_claims
// audit trail; rolling counters; rating penalties. Those layer on
// top of this primitive.
// =====================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { getServiceClient } from '@/lib/supabase/server';
import { recordCreditRefund, type CreditRefundScenario } from '@/lib/payments/creditRefundService';

type AnyClient = SupabaseClient<any, 'public', 'public', any, any>;

export type RefundReason =
  | 'student_cancelled'
  | 'tutor_cancelled'
  | 'tutor_noshow'
  | 'tie_inconclusive'
  | 'slot_conflict'
  | 'student_late_cancel'
  | 'student_noshow'
  | 'admin_manual';

export type RefundFailureCode =
  | 'payment_not_found'
  | 'payment_not_refundable'
  | 'over_refund'
  | 'ledger_already_advanced'
  | 'side_effects_failed'
  | 'invalid_arguments';

export interface RefundFailure {
  ok: false;
  code: RefundFailureCode;
  status: number; // suggested HTTP status for the route to surface
  message: string;
  details?: unknown;
}

export interface RefundSuccess {
  ok: true;
  paymentId: string;
  newPaymentStatus: 'refunded' | 'partially_refunded';
  ledgerAction: 'reverted' | 'replaced' | 'inserted' | 'no_session';
  refundAmountTtd: number;
  retainedAmountTtd: number;
  totalRefundedTtd: number;
  refund: any; // { credit_liability_id, credits_only }
  warning?: string;
}

export type RefundResult = RefundSuccess | RefundFailure;

export interface RefundOptions {
  paymentId: string;
  reason: RefundReason;
  /** Omit for full refund. */
  refundAmountTtd?: number;
  /** Set together with a non-full refundAmountTtd for partial-retention flows. */
  retainedAmountTtd?: number;
  /** User id of the actor (admin, system caller, cancelling user). */
  actorId: string;
  /**
   * Optional override for sessions.status. Examples:
   *   'NO_SHOW_STUDENT' | 'NO_SHOW_TUTOR' | 'MUTUAL_NON_COMPLETION'.
   * If omitted and refund is full + no ledger row exists, the RPC
   * defaults the session to 'CANCELLED' so the cron skips it.
   */
  sessionStatusOverride?: string;
  /** Pass an existing service-role client (e.g. from a route) to reuse it. */
  client?: AnyClient;
}

const fail = (
  code: RefundFailureCode,
  status: number,
  message: string,
  details?: unknown
): RefundFailure => ({ ok: false, code, status, message, details });

export async function refundPayment(opts: RefundOptions): Promise<RefundResult> {
  const admin: AnyClient = opts.client ?? getServiceClient();

  if (!opts.paymentId) {
    return fail('invalid_arguments', 400, 'paymentId is required');
  }
  if (opts.refundAmountTtd !== undefined && (!Number.isFinite(opts.refundAmountTtd) || opts.refundAmountTtd <= 0)) {
    return fail('invalid_arguments', 400, 'refundAmountTtd must be a positive number when provided');
  }
  if (opts.retainedAmountTtd !== undefined && (!Number.isFinite(opts.retainedAmountTtd) || opts.retainedAmountTtd < 0)) {
    return fail('invalid_arguments', 400, 'retainedAmountTtd must be a non-negative number when provided');
  }

  // ---- 1. Load payment ------------------------------------------------
  const { data: payment, error: lookupError } = await admin
    .from('payments')
    .select(
      'id, status, amount_ttd, total_refunded_ttd, payer_id, booking_id, lunipay_payment_id'
    )
    .eq('id', opts.paymentId)
    .maybeSingle();

  if (lookupError) {
    return fail('payment_not_found', 500, lookupError.message, lookupError);
  }
  if (!payment) {
    return fail('payment_not_found', 404, `Payment ${opts.paymentId} not found`);
  }
  if (!['succeeded', 'partially_refunded'].includes(payment.status)) {
    return fail(
      'payment_not_refundable',
      400,
      `Cannot refund a payment in status '${payment.status}'`
    );
  }

  const amountTtd = Number(payment.amount_ttd ?? 0);
  const alreadyRefunded = Number(payment.total_refunded_ttd ?? 0);
  const remaining = +(amountTtd - alreadyRefunded).toFixed(2);

  if (remaining <= 0) {
    return fail('over_refund', 409, 'Payment is already fully refunded');
  }

  const refundAmountTtd =
    opts.refundAmountTtd !== undefined ? +opts.refundAmountTtd.toFixed(2) : remaining;
  const retainedAmountTtd = +(opts.retainedAmountTtd ?? 0).toFixed(2);

  // Cumulative refund cannot exceed the original charge.
  if (alreadyRefunded + refundAmountTtd > amountTtd + 0.005) {
    return fail(
      'over_refund',
      400,
      `Cumulative refund TT$${(alreadyRefunded + refundAmountTtd).toFixed(2)} would exceed payment amount TT$${amountTtd.toFixed(2)}`
    );
  }

  // Refund + retained must reconcile against the original charge.
  if (retainedAmountTtd > 0 && refundAmountTtd + retainedAmountTtd > amountTtd + 0.005) {
    return fail(
      'invalid_arguments',
      400,
      `refundAmountTtd + retainedAmountTtd (${(refundAmountTtd + retainedAmountTtd).toFixed(2)}) exceeds payment amount ${amountTtd.toFixed(2)}`
    );
  }

  // ---- 2. Pre-flight: ledger past 'owed'? ----------------------------
  if (payment.booking_id) {
    const { data: sessionRow } = await admin
      .from('sessions')
      .select('id, status')
      .eq('booking_id', payment.booking_id)
      .maybeSingle();

    if (sessionRow?.id) {
      const { data: ledgerRow } = await admin
        .from('payout_ledger')
        .select('id, status')
        .eq('session_id', sessionRow.id)
        .maybeSingle();

      if (ledgerRow && ['release_ready', 'released'].includes(ledgerRow.status)) {
        return fail(
          'ledger_already_advanced',
          409,
          `Cannot refund: tutor payout for this session is already in '${ledgerRow.status}'. Reverse the payout manually first.`
        );
      }
    }
  }

  // ---- 3. Record the credit, then apply side-effects ------------------
  const scenarioMap: Record<string, CreditRefundScenario> = {
    student_cancelled: 'student_cancelled',
    student_late_cancel: 'student_late_cancel',
    tutor_cancelled: 'tutor_cancelled',
    tutor_noshow: 'noshow_tutor',
    tie_inconclusive: 'noshow_tie',
    slot_conflict: 'slot_conflict',
    admin_manual: 'admin_manual',
    student_noshow: 'student_cancelled',
  };
  const scenario: CreditRefundScenario = scenarioMap[opts.reason] ?? 'admin_manual';

  // For late student cancel: student gets credit_amount, tutor gets cash payout.
  const tutorCashPayoutTtd = opts.reason === 'student_late_cancel' ? retainedAmountTtd : 0;

  const creditResult = await recordCreditRefund({
    admin,
    userId: payment.payer_id,
    userRole: 'student',
    scenario,
    reason: opts.reason,
    creditAmountTtd: refundAmountTtd,
    originalAmountTtd: amountTtd,
    tutorCashPayoutTtd,
    bookingId: payment.booking_id ?? null,
    originalPaymentId: payment.id,
    originalLunipayTransactionId: payment.lunipay_payment_id ?? null,
    metadata: { actor_id: opts.actorId, session_status_override: opts.sessionStatusOverride },
  });

  if (!creditResult.ok) {
    return fail('side_effects_failed', 500, creditResult.message);
  }

  // Mark payment as refunded in our DB so the booking can cancel cleanly.
  const newStatus = refundAmountTtd >= remaining ? 'refunded' : 'partially_refunded';
  await admin.from('payments').update({
    status: newStatus,
    total_refunded_ttd: +(alreadyRefunded + refundAmountTtd).toFixed(2),
    cancel_reason: opts.reason,
    updated_at: new Date().toISOString(),
  }).eq('id', payment.id);

  // Apply session/ledger side-effects via RPC.
  const rpcPayload: Record<string, unknown> = {
    payment_id: payment.id,
    refund_amount_ttd: refundAmountTtd,
    retained_amount_ttd: retainedAmountTtd,
    retained_payout_ttd: tutorCashPayoutTtd,
    retained_platform_fee_ttd: 0,
    reason: opts.reason,
    refund_payload: { credit_liability_id: creditResult.liabilityId, credits_only: true },
  };
  if (opts.sessionStatusOverride) {
    rpcPayload.session_status_override = opts.sessionStatusOverride;
  }
  const { error: rpcError } = await admin.rpc('apply_refund_side_effects', { p_payload: rpcPayload });
  if (rpcError) {
    console.warn('[refundService] apply_refund_side_effects warning:', rpcError.message);
  }

  return {
    ok: true,
    paymentId: payment.id,
    newPaymentStatus: newStatus,
    ledgerAction: 'no_session',
    refundAmountTtd,
    retainedAmountTtd,
    totalRefundedTtd: +(alreadyRefunded + refundAmountTtd).toFixed(2),
    refund: { credit_liability_id: creditResult.liabilityId, credits_only: true },
  };
}
