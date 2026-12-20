// Refund planning for Finance (new). Pure — no database, no network.
//
// The tutor's share of a refund is proportional: refunding R of what the
// student paid (S) takes R/S of the tutor's original pay for that invoice.
//   - Whatever of that share is still open on the line comes off the line
//     (the whole line is removed when nothing of it is left).
//   - Whatever was already paid to the tutor follows the payout rule:
//       advance — taken off their next payout;
//       absorb  — iTutor carries it, the tutor keeps the money.
// A line that is in a prepared (not yet sent) payout cannot be refunded until
// that payout is cancelled — or use "cancel by refunding" on the payout.

import { type Currency, formatMoney, formatTtd, roundTtd } from './money';

export class RefundError extends Error {
  name = 'RefundError';
}

export type RefundRule = 'advance' | 'absorb';
export type DiscountCarrier = 'itutor' | 'tutor';
export type PayoutSchedule = 'on_due_date' | 'weekly_friday' | 'monthly_first' | 'manual';

export type PayoutRules = {
  payByDays: number;
  discountCarrier: DiscountCarrier;
  refundAfterPayout: RefundRule;
};

export const DEFAULT_RULES: PayoutRules = { payByDays: 14, discountCarrier: 'itutor', refundAfterPayout: 'advance' };

export const SCHEDULE_LABEL: Record<PayoutSchedule, string> = {
  on_due_date: 'On each due date',
  weekly_friday: 'Weekly, on Friday',
  monthly_first: 'Monthly, on the 1st',
  manual: 'Only when I pay',
};

export type RefundLine = {
  id: string;
  tutor_id: string | null;
  student_id: string | null;
  class_name: string | null;
  stripe_invoice_id: string;
  /** What the student paid on the Stripe invoice (TTD). */
  student_paid_ttd: number;
  class_price_ttd: number;
  /** The tutor's line, in its own currency. owed_amount null = amount missing. */
  currency: Currency;
  owed_amount: number | null;
  allocated_amount: number;
  paid_amount: number;
  payout_status: string;
  refund_reduction: number;
};

export type TutorEffect =
  | 'none'
  | 'line_reduced'
  | 'line_removed'
  | 'advance'
  | 'absorbed'
  | 'reduced_and_advance'
  | 'reduced_and_absorbed'
  | 'needs_review';

export type RefundPlan = {
  /** Student money refunded (TTD, the invoice currency). */
  amount: number;
  /** Tutor-side figures below are in tutorCurrency. */
  tutorCurrency: Currency;
  refundable: number;
  tutorShare: number;
  openReduction: number;
  advance: number;
  absorbed: number;
  newTutorAmount: number;
  refundedClass: number;
  effect: TutorEffect;
  ruleApplied: RefundRule | null;
};

export function describeTutorEffect(p: {
  effect: TutorEffect | string;
  currency?: Currency | string | null;
  open_reduction?: number;
  advance_amount?: number;
  absorbed_amount?: number;
}): string {
  const c = (p.currency === 'USD' ? 'USD' : 'TTD') as Currency;
  const red = formatMoney(p.open_reduction ?? 0, c);
  const adv = formatMoney(p.advance_amount ?? 0, c);
  const abs = formatMoney(p.absorbed_amount ?? 0, c);
  switch (p.effect) {
    case 'line_removed':
      return `Tutor not paid yet: open line removed (${red})`;
    case 'line_reduced':
      return `Tutor not paid yet: open line reduced by ${red}`;
    case 'advance':
      return `Tutor already paid: ${adv} taken off their next payout`;
    case 'absorbed':
      return `Tutor already paid: iTutor absorbed ${abs}`;
    case 'reduced_and_advance':
      return `Open line reduced by ${red}; ${adv} taken off their next payout`;
    case 'reduced_and_absorbed':
      return `Open line reduced by ${red}; iTutor absorbed ${abs}`;
    case 'needs_review':
      return 'Refunded in Stripe, but the tutor’s money was not adjusted. Check it.';
    default:
      return 'No change to the tutor’s money';
  }
}

export function planRefund(args: {
  line: RefundLine;
  amount: number;
  /** Already refunded on this invoice (done or pending). */
  alreadyRefunded: number;
  /** Tutor shares of earlier refunds on this invoice. */
  priorTutorShares: number;
  rule: RefundRule;
  /** Cancel by refunding: refunding money the payout covered, after cancelling it. */
  allowPrepared?: boolean;
}): RefundPlan {
  const { line, rule } = args;
  const amount = roundTtd(args.amount);
  const paidByStudent = roundTtd(line.student_paid_ttd);
  const refundable = roundTtd(paidByStudent - args.alreadyRefunded);

  if (!Number.isFinite(amount) || amount <= 0) throw new RefundError('Enter an amount above zero.');
  if (refundable <= 0) throw new RefundError('This invoice has already been refunded in full.');
  if (amount > refundable) throw new RefundError(`At most ${formatTtd(refundable)} can still be refunded on this invoice.`);
  if (!args.allowPrepared && line.allocated_amount > line.paid_amount) {
    throw new RefundError(
      'The tutor’s pay for this invoice is in a prepared payout. Cancel that payout first, or use “cancel by refunding” on it.'
    );
  }

  if (line.owed_amount == null) {
    // The tutor's amount is not known yet (USD missing): refund the student,
    // leave the tutor's money for a person to settle from Exceptions.
    return {
      amount, tutorCurrency: line.currency, refundable, tutorShare: 0, openReduction: 0, advance: 0, absorbed: 0,
      newTutorAmount: 0, refundedClass: paidByStudent > 0 ? roundTtd((line.class_price_ttd * amount) / paidByStudent) : 0,
      effect: 'needs_review', ruleApplied: null,
    };
  }
  const tutorOriginal = roundTtd(line.owed_amount + line.refund_reduction);
  const proportional = paidByStudent > 0 ? roundTtd((tutorOriginal * amount) / paidByStudent) : 0;
  // A refund of everything that is left takes all of what is left of the tutor's share.
  const shareLeft = roundTtd(tutorOriginal - args.priorTutorShares);
  const tutorShare = amount === refundable ? Math.max(0, shareLeft) : Math.max(0, Math.min(proportional, shareLeft));

  const openPart = line.payout_status === 'paid' ? 0 : roundTtd(line.owed_amount - line.paid_amount);
  const openReduction = roundTtd(Math.min(tutorShare, Math.max(0, openPart)));
  const rest = roundTtd(tutorShare - openReduction);
  const advance = rule === 'advance' ? rest : 0;
  const absorbed = rule === 'absorb' ? rest : 0;
  const newTutorAmount = roundTtd(line.owed_amount - openReduction);

  let effect: TutorEffect = 'none';
  if (openReduction > 0 && rest > 0) effect = rule === 'advance' ? 'reduced_and_advance' : 'reduced_and_absorbed';
  else if (openReduction > 0) effect = newTutorAmount === 0 && line.paid_amount === 0 ? 'line_removed' : 'line_reduced';
  else if (rest > 0) effect = rule === 'advance' ? 'advance' : 'absorbed';

  const refundedClass = paidByStudent > 0 ? roundTtd((line.class_price_ttd * amount) / paidByStudent) : 0;

  return {
    amount,
    tutorCurrency: line.currency,
    refundable,
    tutorShare: roundTtd(tutorShare),
    openReduction,
    advance,
    absorbed,
    newTutorAmount,
    refundedClass,
    effect,
    ruleApplied: rest > 0 ? rule : null,
  };
}

/** The student money behind part of a tutor's line (for cancel by refunding). */
export function studentAmountForTutorAmount(line: RefundLine, tutorAmount: number): number {
  if (line.owed_amount == null) return 0;
  const tutorOriginal = roundTtd(line.owed_amount + line.refund_reduction);
  if (tutorOriginal <= 0) return 0;
  return roundTtd((line.student_paid_ttd * tutorAmount) / tutorOriginal);
}
