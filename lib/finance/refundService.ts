// Refunds and holds for Finance (new). Server only.
//
// refundInvoice: plan the tutor effect, refund in Stripe (test mode), then
// record the refund and its effect in one transaction. Stripe goes first
// because it is where money moves; if recording then fails, a refund row is
// still saved as "needs review" so the money is never invisible.
//
// cancelPayoutByRefunding: cancel a prepared payout (its lines reopen), then
// refund each student for the part of their invoice the payout covered —
// which removes that part of the reopened line.

import { formatTtd, roundTtd } from './money';
import type { Actor, PayoutRepo, ServiceEnv } from './payoutService';
import {
  type PayoutRules,
  type RefundLine,
  type RefundPlan,
  RefundError,
  describeTutorEffect,
  planRefund,
  studentAmountForTutorAmount,
} from './refunds';

export type RefundStatus = 'succeeded' | 'pending' | 'failed';

export type RefundRecord = {
  refund: {
    id: string;
    stripe_refund_id: string | null;
    stripe_invoice_id: string;
    line_id: string | null;
    payout_id: string | null;
    student_id: string | null;
    tutor_id: string | null;
    class_name: string | null;
    amount_ttd: number;
    reason: string;
    status: RefundStatus;
    failure_message: string | null;
    // stripe = made directly in Stripe, mirrored by the sync (migration 318)
    source: 'invoice' | 'payout_cancel' | 'stripe';
    tutor_effect: string;
    rule_applied: string | null;
    /** Tutor-side amounts below are in tutor_currency (the line's currency). */
    tutor_currency: string;
    tutor_share: number;
    open_reduction: number;
    advance_amount: number;
    absorbed_amount: number;
    note: string | null;
  };
  line: {
    id: string;
    expected_owed_amount: number;
    expected_allocated_amount: number;
    expected_paid_amount: number;
    new_owed_amount: number;
    refunded_class_ttd: number;
  } | null;
  activity: { action: string; entity_type: string; entity_id: string; before?: unknown; after?: unknown; note?: string | null }[];
};

export interface RefundRepo {
  lineByInvoice(invoiceId: string): Promise<RefundLine | null>;
  lineById(lineId: string): Promise<RefundLine | null>;
  /** Done or pending refunds on an invoice: student money and tutor shares. */
  refundTotals(invoiceId: string): Promise<{ refunded: number; tutorShares: number }>;
  rules(): Promise<PayoutRules>;
  recordRefund(record: RefundRecord, actor: Actor): Promise<void>;
  payoutForCancel(payoutId: string): Promise<{ id: string; status: string; tutor_id: string; allocations: { line_id: string; amount: number }[] } | null>;
}

export interface StripeRefunds {
  refundInvoice(args: {
    invoiceId: string;
    amountCents: number;
    idempotencyKey: string;
    metadata: Record<string, string>;
  }): Promise<{ id: string | null; status: RefundStatus; failureMessage?: string | null }>;
}

export type RefundDeps = { refunds: RefundRepo; stripe: StripeRefunds; payouts: PayoutRepo };

function validReason(reason: string | null | undefined): string {
  const r = (reason ?? '').trim();
  if (r.length < 3) throw new RefundError('Type a reason for the refund.');
  return r.slice(0, 500);
}

/** What a refund would do to the tutor's money, without doing it. */
export async function previewRefund(deps: RefundDeps, invoiceId: string, amount: number) {
  const line = await deps.refunds.lineByInvoice(invoiceId);
  if (!line) throw new RefundError('No payment line for this invoice. Sync with Stripe first.');
  const [totals, rules] = await Promise.all([deps.refunds.refundTotals(invoiceId), deps.refunds.rules()]);
  const plan = planRefund({ line, amount, alreadyRefunded: totals.refunded, priorTutorShares: totals.tutorShares, rule: rules.refundAfterPayout });
  return {
    plan,
    refundable: plan.refundable,
    effectText: describeTutorEffect({
      effect: plan.effect,
      currency: plan.tutorCurrency,
      open_reduction: plan.openReduction,
      advance_amount: plan.advance,
      absorbed_amount: plan.absorbed,
    }),
  };
}

function buildRecord(args: {
  id: string;
  line: RefundLine;
  plan: RefundPlan | null;
  amount: number;
  reason: string;
  status: RefundStatus;
  stripeRefundId: string | null;
  failure: string | null;
  source: 'invoice' | 'payout_cancel';
  payoutId: string | null;
}): RefundRecord {
  const { line, plan } = args;
  const done = args.status !== 'failed' && plan;
  // Only touch the line when its amount is known.
  const touchLine = done && line.owed_amount != null && plan!.effect !== 'needs_review';
  return {
    refund: {
      id: args.id,
      stripe_refund_id: args.stripeRefundId,
      stripe_invoice_id: line.stripe_invoice_id,
      line_id: line.id,
      payout_id: args.payoutId,
      student_id: line.student_id,
      tutor_id: line.tutor_id,
      class_name: line.class_name,
      amount_ttd: roundTtd(args.amount),
      reason: args.reason,
      status: args.status,
      failure_message: args.failure,
      source: args.source,
      tutor_effect: done ? plan!.effect : 'none',
      rule_applied: done ? plan!.ruleApplied : null,
      tutor_currency: line.currency,
      tutor_share: done ? plan!.tutorShare : 0,
      open_reduction: done ? plan!.openReduction : 0,
      advance_amount: done ? plan!.advance : 0,
      absorbed_amount: done ? plan!.absorbed : 0,
      note: done && plan!.effect === 'needs_review' ? 'Tutor amount unknown (amount missing): settle the tutor side by hand.' : null,
    },
    line: touchLine
      ? {
          id: line.id,
          expected_owed_amount: line.owed_amount!,
          expected_allocated_amount: line.allocated_amount,
          expected_paid_amount: line.paid_amount,
          new_owed_amount: plan!.newTutorAmount,
          refunded_class_ttd: plan!.refundedClass,
        }
      : null,
    activity: [
      {
        action: args.status === 'failed' ? 'refund.failed' : 'refund.create',
        entity_type: 'refund',
        entity_id: args.id,
        after: {
          invoice: line.stripe_invoice_id,
          amount_ttd: roundTtd(args.amount),
          status: args.status,
          tutor_id: line.tutor_id,
          tutor_effect: done ? plan!.effect : 'none',
          source: args.source,
          payout_id: args.payoutId,
          ...(args.failure ? { failure: args.failure } : {}),
        },
        note: args.reason,
      },
    ],
  };
}

export async function refundInvoice(
  deps: RefundDeps,
  actor: Actor,
  args: { invoiceId: string; amount: number; reason: string; source?: 'invoice' | 'payout_cancel'; payoutId?: string | null },
  env: ServiceEnv
): Promise<RefundRecord> {
  const reason = validReason(args.reason);
  const line = await deps.refunds.lineByInvoice(args.invoiceId);
  if (!line) throw new RefundError('No payment line for this invoice. Sync with Stripe first.');
  const [totals, rules] = await Promise.all([deps.refunds.refundTotals(args.invoiceId), deps.refunds.rules()]);
  const plan = planRefund({
    line,
    amount: args.amount,
    alreadyRefunded: totals.refunded,
    priorTutorShares: totals.tutorShares,
    rule: rules.refundAfterPayout,
  });

  const id = env.newId();
  const source = args.source ?? 'invoice';
  const payoutId = args.payoutId ?? null;

  let stripeResult: { id: string | null; status: RefundStatus; failureMessage?: string | null };
  try {
    stripeResult = await deps.stripe.refundInvoice({
      invoiceId: args.invoiceId,
      amountCents: Math.round(plan.amount * 100),
      idempotencyKey: `fin-refund-${id}`,
      metadata: { finance_refund_id: id, source, reason: reason.slice(0, 450) },
    });
  } catch (err) {
    stripeResult = { id: null, status: 'failed', failureMessage: (err as Error).message };
  }

  const record = buildRecord({
    id,
    line,
    plan,
    amount: plan.amount,
    reason,
    status: stripeResult.status,
    stripeRefundId: stripeResult.id,
    failure: stripeResult.status === 'failed' ? stripeResult.failureMessage ?? 'Stripe refused the refund' : null,
    source,
    payoutId,
  });

  try {
    await deps.refunds.recordRefund(record, actor);
  } catch (err) {
    if (stripeResult.status === 'failed') throw err;
    // Money moved in Stripe; never lose sight of it.
    const fallback: RefundRecord = {
      ...record,
      line: null,
      refund: {
        ...record.refund,
        tutor_effect: 'needs_review',
        rule_applied: null,
        tutor_share: 0,
        open_reduction: 0,
        advance_amount: 0,
        absorbed_amount: 0,
        note: `Tutor money not adjusted: ${(err as Error).message}`.slice(0, 500),
      },
    };
    await deps.refunds.recordRefund(fallback, actor);
    throw new RefundError(
      `Refunded ${formatTtd(plan.amount)} in Stripe, but the tutor’s money could not be adjusted (${(err as Error).message}). It is listed on Refunds as “needs review”.`
    );
  }
  return record;
}

export async function cancelPayoutByRefunding(
  deps: RefundDeps,
  actor: Actor,
  payoutId: string,
  reason: string,
  env: ServiceEnv
) {
  const why = validReason(reason);
  const payout = await deps.refunds.payoutForCancel(payoutId);
  if (!payout) throw new RefundError('Payout not found.');
  if (payout.status !== 'prepared') throw new RefundError(`Only a prepared payout can be cancelled (this one is ${payout.status}).`);
  if (payout.allocations.length === 0) {
    throw new RefundError('This payout covers no student payments, so there is nothing to refund. Cancel it normally.');
  }

  // Work out each student refund before anything changes.
  const jobs: { invoiceId: string; amount: number }[] = [];
  for (const a of payout.allocations) {
    const line = await deps.refunds.lineById(a.line_id);
    if (!line) continue;
    const totals = await deps.refunds.refundTotals(line.stripe_invoice_id);
    const refundable = roundTtd(line.student_paid_ttd - totals.refunded);
    const amount = Math.min(refundable, studentAmountForTutorAmount(line, a.amount));
    if (amount > 0) jobs.push({ invoiceId: line.stripe_invoice_id, amount });
  }

  await deps.payouts.cancelPayout(payoutId, `${why} (cancelled by refunding the students)`, actor);

  const results: { invoiceId: string; amount: number; status: RefundStatus | 'error'; message?: string }[] = [];
  for (const j of jobs) {
    try {
      const r = await refundInvoice(deps, actor, { invoiceId: j.invoiceId, amount: j.amount, reason: why, source: 'payout_cancel', payoutId }, env);
      results.push({ invoiceId: j.invoiceId, amount: j.amount, status: r.refund.status, message: r.refund.failure_message ?? undefined });
    } catch (err) {
      results.push({ invoiceId: j.invoiceId, amount: j.amount, status: 'error', message: (err as Error).message });
    }
  }
  return results;
}

// ---------------------------------------------------------------------
// Holds
// ---------------------------------------------------------------------

export interface HoldRepo {
  setHold(tutorId: string, onHold: boolean, reason: string | null, actor: Actor): Promise<void>;
}

export async function holdTutor(repo: HoldRepo, actor: Actor, tutorId: string, reason: string) {
  const r = (reason ?? '').trim();
  if (r.length < 3) throw new RefundError('A hold needs a reason.');
  await repo.setHold(tutorId, true, r.slice(0, 300), actor);
}

export async function releaseHold(repo: HoldRepo, actor: Actor, tutorId: string) {
  await repo.setHold(tutorId, false, null, actor);
}
