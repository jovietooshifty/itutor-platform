// One answer to "how is this class priced, in words?", so a listing card, a
// class page and a checkout can never describe the same class differently.
//
//   crash course  "TT$2,000 total · Pay once"   (pricing_model 'ONE_TIME')
//   monthly       "TT$120/month"
//   per session   "TT$80/session"
//   free          null
//
// Client-safe: no server imports.

import { isCourseGroup, isMonthlyPaidGroup, type GroupPricingFields } from '@/lib/payments/groupPricing';

export type ClassPriceKind = 'course' | 'monthly' | 'session';

export interface ClassPriceLabel {
  kind: ClassPriceKind;
  /** TTD, before any processing fee or promotion. */
  amount: number;
  /** "TT$2,000" */
  amountText: string;
  /** What follows the amount: " total" | "/month" | "/session". */
  unit: string;
  /** A second, quieter line: "Pay once" for a course, otherwise null. */
  caption: string | null;
  /** The whole thing on one line: "TT$2,000 total · Pay once" / "TT$120/month". */
  text: string;
  /** Does this price charge again? Never for a crash course. */
  recurring: boolean;
}

export function formatTtd(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return `TT$${rounded.toLocaleString('en-US', {
    minimumFractionDigits: rounded % 1 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

export function classPriceLabel(group: GroupPricingFields | null | undefined): ClassPriceLabel | null {
  if (!group) return null;
  if (isCourseGroup(group)) {
    const amount = Number(group.price_per_course);
    const amountText = formatTtd(amount);
    return {
      kind: 'course',
      amount,
      amountText,
      unit: ' total',
      caption: 'Pay once',
      text: `${amountText} total · Pay once`,
      recurring: false,
    };
  }
  if (isMonthlyPaidGroup(group)) {
    const amount = Number(group.price_monthly);
    const amountText = formatTtd(amount);
    return { kind: 'monthly', amount, amountText, unit: '/month', caption: null, text: `${amountText}/month`, recurring: true };
  }
  const perSession = Number(group.price_per_session ?? 0);
  if (group.pricing_model === 'PER_SESSION' && Number.isFinite(perSession) && perSession > 0) {
    const amountText = formatTtd(perSession);
    return { kind: 'session', amount: perSession, amountText, unit: '/session', caption: null, text: `${amountText}/session`, recurring: true };
  }
  return null;
}

/** Shorthand for card data that only carries pricing_model + price fields. */
export function isCourseLabel(label: ClassPriceLabel | null | undefined): boolean {
  return label?.kind === 'course';
}
