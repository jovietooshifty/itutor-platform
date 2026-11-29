// Coupons, scholarships and promotions: the pure arithmetic, shared by the
// tutor's create screen, the family's quote and checkout so none of them can
// disagree about what a discount costs.
//
// No server imports here — the tutor UI uses this in the browser.

export type PromotionKind =
  | 'early-bird'
  | 'time-limited'
  | 'open-ended'
  | 'personal-coupon'
  | 'coupon'
  | 'scholarship';

/** The group_promotions columns pricing needs. new_price_ttd/code/max_uses arrive in migration 300. */
export interface PromotionRow {
  id: string;
  group_id?: string;
  kind: PromotionKind | string;
  discount: number;
  student_cap?: number | null;
  duration_days?: number | null;
  user_id?: string | null;
  expires_at?: string | null;
  price_duration_months?: number | null;
  created_at?: string | null;
  new_price_ttd?: number | string | null;
  code?: string | null;
  max_uses?: number | null;
  use_count?: number | null;
  active?: boolean;
  redeemed_at?: string | null;
}

/**
 * The lowest price above zero a discount may set. Stripe refuses tiny charges
 * (about US$0.50), and the processing-fee gross-up is on top, so a TT$1 base
 * is not something a card can be charged. Zero is allowed only for a free
 * scholarship, which never reaches Stripe.
 */
export const MIN_PAID_PRICE_TTD = 5;

/** Kinds a family gets without doing anything (never a code coupon). */
export const AUTO_KINDS: readonly string[] = ['early-bird', 'time-limited', 'open-ended', 'personal-coupon', 'scholarship'];
/** The class-wide promotions the marketplace may badge. */
export const CLASS_WIDE_KINDS: readonly string[] = ['early-bird', 'time-limited', 'open-ended'];
export const PERSONAL_KINDS: readonly string[] = ['personal-coupon', 'scholarship'];

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** What a class costs per payment before any discount. ONE_TIME (crash course) bills price_per_course once. */
export function basePriceOf(group: {
  pricing_model?: string | null;
  price_monthly?: number | string | null;
  price_per_course?: number | string | null;
}): number {
  const raw = group.pricing_model === 'ONE_TIME' ? group.price_per_course : group.price_monthly;
  const n = Number(raw ?? 0);
  return Number.isFinite(n) && n > 0 ? round2(n) : 0;
}

export const isOneTime = (group: { pricing_model?: string | null }) => group.pricing_model === 'ONE_TIME';

/**
 * The price this promotion charges against `base`. A fixed price the teacher
 * typed wins; otherwise the percentage. Never above the base (a class whose
 * price was lowered below a coupon's price simply gets no discount from it).
 */
export function promotionPrice(promo: Pick<PromotionRow, 'discount' | 'new_price_ttd'>, base: number): number {
  const fixed = promo.new_price_ttd === null || promo.new_price_ttd === undefined ? null : Number(promo.new_price_ttd);
  const price = fixed !== null && Number.isFinite(fixed)
    ? fixed
    : base * (1 - Number(promo.discount ?? 0) / 100);
  return Math.max(0, Math.min(base, round2(price)));
}

/** Whole-number percentage off, for display ("25% off"). */
export function discountPercentFor(base: number, price: number): number {
  if (!(base > 0)) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - price / base) * 100)));
}

/**
 * Is this row usable right now, as far as its own rules go? Usage caps that
 * need a count (early-bird student_cap, coupon max_uses) are the caller's.
 */
export function isPromotionLive(promo: PromotionRow, now: Date = new Date()): boolean {
  if (promo.active === false) return false;
  if (promo.redeemed_at) return false;
  if (promo.expires_at && new Date(promo.expires_at) <= now) return false;
  // The legacy time-limited window: created_at + duration_days.
  if (promo.kind === 'time-limited' && promo.duration_days && promo.created_at) {
    const end = new Date(promo.created_at);
    end.setDate(end.getDate() + promo.duration_days);
    if (end <= now) return false;
  }
  // A time-limited promotion needs SOME end; one with neither is malformed.
  if (promo.kind === 'time-limited' && !promo.duration_days && !promo.expires_at) return false;
  return true;
}

/** price_duration_months -> what Stripe needs. NULL = every payment. */
export function stripeDurationFor(months: number | null | undefined):
  | { duration: 'forever' }
  | { duration: 'once' }
  | { duration: 'repeating'; duration_in_months: number } {
  if (months === null || months === undefined || !Number.isFinite(Number(months)) || Number(months) < 1) {
    return { duration: 'forever' };
  }
  const n = Math.floor(Number(months));
  if (n === 1) return { duration: 'once' };
  return { duration: 'repeating', duration_in_months: n };
}

/** "first payment only", "first 3 payments", "every payment". */
export function durationPhrase(months: number | null | undefined): string {
  if (months === null || months === undefined) return 'every payment';
  if (Number(months) <= 1) return 'the first payment only';
  return `the first ${months} payments`;
}

/** Same rounding as calculateCommissionForTutor (lib/utils/commissionCalculator). */
export function payoutAt(price: number, commissionRate: number): { payout: number; commission: number } {
  const commission = round2(price * commissionRate);
  return { payout: round2(price - commission), commission };
}

/** TT$ display. Plain string building — never String.replace with a "$" replacement. */
export function ttd(n: number): string {
  const v = round2(n);
  return 'TT$' + (Number.isInteger(v) ? String(v) : v.toFixed(2));
}
