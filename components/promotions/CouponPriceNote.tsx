'use client';

// The family's discounted price, said plainly: what they pay, how many
// payments it covers, and what it goes back to. Also says why a coupon from a
// link did not apply. Design-system styled (new UI); reads a PriceQuote.

import { SealPercent, WarningCircle } from '@phosphor-icons/react';
import type { PriceQuote } from '@/lib/promotions/couponLink';
import { durationPhrase, ttd } from '@/lib/promotions/pricing';

const SOURCE_LABEL: Record<string, string> = {
  coupon: 'Coupon applied',
  scholarship: 'Your scholarship',
  personal: 'Your coupon',
  promotion: 'Class promotion',
};

/** "TT$150 for the first payment only, then TT$200 a month." */
export function quoteChargeSentence(quote: PriceQuote | null, fallbackPrice: number): string | null {
  if (!quote) return null;
  const base = quote.base_price || fallbackPrice;
  const best = quote.best;
  if (!best) return null;
  if (best.price <= 0) return 'This class is free for you. Nothing is charged.';
  if (quote.one_time) return `You'll be charged ${ttd(best.price)} (normally ${ttd(base)}).`;
  if (best.duration_months === null) return `You'll be charged ${ttd(best.price)} each month.`;
  return `You'll be charged ${ttd(best.price)} for ${durationPhrase(best.duration_months)}, then ${ttd(base)} each month.`;
}

export function CouponPriceNote({ quote, forName }: { quote: PriceQuote | null; forName?: string | null }) {
  if (!quote) return null;
  const { best, coupon } = quote;
  const couponProblem = coupon && coupon.status !== 'applied' ? coupon.message : null;

  return (
    <>
      {best ? (
        <div className="flex items-start gap-ds-3 rounded-ds-card bw-hair border-ink bg-surface-card p-ds-card">
          <span aria-hidden className="flex size-[34px] flex-none items-center justify-center rounded-ds-sm bg-brand text-ink">
            <SealPercent size={18} weight="bold" />
          </span>
          <div className="min-w-0">
            <p className="m-0 text-[13px] font-extrabold uppercase tracking-[0.04em] text-ink-muted">
              {SOURCE_LABEL[best.source] ?? 'Discount'}
              {forName ? ` · for ${forName}` : ''}
            </p>
            <p className="m-0 mt-[2px] text-[15px] font-extrabold leading-[19px] text-ink">
              {best.price <= 0 ? 'Free' : ttd(best.price)}
              <span className="ml-ds-1 font-bold text-ink-muted line-through">{ttd(quote.base_price)}</span>
              {best.price > 0 ? <span className="ml-ds-1 font-bold text-ink">· {best.discount_percent}% off</span> : null}
            </p>
            <p className="m-0 mt-[2px] text-[13px] leading-[18px] text-ink-muted">
              {best.price <= 0
                ? 'Every payment is covered.'
                : quote.one_time
                  ? 'For this course.'
                  : best.duration_months === null
                    ? 'For every monthly payment.'
                    : `For ${durationPhrase(best.duration_months)}, then ${ttd(quote.base_price)} a month.`}
              {best.expires_at && best.source !== 'scholarship'
                ? ` Offer ends ${new Date(best.expires_at).toLocaleDateString('en-TT', { day: 'numeric', month: 'long' })}.`
                : ''}
            </p>
          </div>
        </div>
      ) : null}
      {couponProblem ? (
        <div className="flex items-start gap-ds-2 rounded-ds-card bw-hair border-ink bg-accent-yellow p-ds-3">
          <WarningCircle size={18} weight="bold" className="mt-[1px] flex-none text-ink" aria-hidden />
          <p className="m-0 text-[13px] leading-[18px] text-ink">
            <strong>Coupon {coupon!.code}:</strong> {couponProblem}
          </p>
        </div>
      ) : null}
    </>
  );
}
