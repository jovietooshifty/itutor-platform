'use client';

// "Use your credits" on a class's join flow. Two choices:
//
//   none       pay by card as usual
//   one_month  one month only, paid with credits (scenario B), with a card
//              covering the remainder when the credits fall short. Never
//              renews; the student is invited to subscribe before it ends.
//
// THERE IS NO THIRD OPTION, AND THERE MUST NOT BE. Credits off the first
// month of a SUBSCRIPTION — scenario C — was offered here until 2026-10-26
// and did nothing at all: no caller ever read the choice, so the student was
// charged the full price by card and kept credits they had just been told
// were being spent. It is not merely restored-and-broken, it is unwanted:
// credits must never start a subscription (owner's rule). Spending credits
// is a one-off month, and continuing afterwards is a decision taken at the
// full price.
//
// Renders nothing for someone with no spendable credits, and the figures
// shown are exact. The month is priced like checkout prices it (13 Dec): the
// class's promotion, the student's scholarship and the link's coupon all
// apply, so a TT$120 class with a 33% coupon uses TT$80 of credits, not 120.
// Pass the same couponCode the join sends, and childId when a parent buys.

import { useEffect, useState } from 'react';
import { Gift } from 'lucide-react';
import { cn } from '@/lib/utils';
import { fmtCredits, useCredits } from '@/lib/credits/useCredits';
import type { CreditQuote } from '@/lib/credits/quote';

export type CreditChoice = 'none' | 'one_month';

export default function CheckoutCreditsChoice({
  groupId,
  value,
  onChange,
  variant = 'legacy',
  couponCode,
  childId,
}: {
  groupId: string;
  /** The class coupon from the share link, as the join sends it. */
  couponCode?: string | null;
  /** A parent buying for a child: the child's scholarship applies. */
  childId?: string | null;
  value: CreditChoice;
  onChange: (choice: CreditChoice) => void;
  /** 'ds' draws it in the new design system (new-UI join sheets). Same rules. */
  variant?: 'legacy' | 'ds';
}) {
  const { data } = useCredits('lite');
  const balance = data?.available && !data.suspended ? data.wallet?.available ?? 0 : 0;
  const [month, setMonth] = useState<CreditQuote | null>(null);

  useEffect(() => {
    if (balance <= 0) return;
    let cancelled = false;
    (async () => {
      // Scenario B only. C was asked for here too, purely to label an option
      // that did nothing — a wasted round trip on every class page.
      const q = new URLSearchParams({ groupId, scenario: 'B' });
      if (couponCode) q.set('coupon', couponCode);
      if (childId) q.set('childId', childId);
      const b = await fetch(`/api/credits/quote?${q}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      if (cancelled) return;
      setMonth(b?.available ? (b.quote as CreditQuote) : null);
    })();
    return () => {
      cancelled = true;
    };
  }, [groupId, balance, couponCode, childId]);

  if (balance <= 0) return null;

  const options: Array<{ v: CreditChoice; title: string; detail: string; disabled?: boolean }> = [
    { v: 'none', title: 'Pay by card', detail: 'Keep your credits for later.' },
  ];
  if (month && month.creditsApplied > 0) {
    options.push({
      v: 'one_month',
      title: month.fullCoverage ? 'Pay for one month with credits' : `One month: ${fmtCredits(month.creditsApplied)} credits + ${fmtCredits(month.cashGross)} by card`,
      detail: month.fullCoverage
        ? `Uses ${fmtCredits(month.creditsApplied)} of your credits. No card needed, and it does not renew.`
        : 'One month only. It does not renew; you can subscribe before it ends to keep your place.',
    });
  }
  if (options.length === 1) return null;

  if (variant === 'ds') {
    return (
      <section className="flex flex-col gap-ds-2" role="radiogroup" aria-label="Use your credits">
        <h3 className="m-0 flex items-baseline gap-ds-2 text-[15px] font-extrabold text-ink">
          Use your credits
          <span className="text-[13px] font-bold text-ink-muted">{fmtCredits(balance)} available</span>
        </h3>
        {options.map((opt) => {
          const selected = value === opt.v;
          return (
            <button
              key={opt.v}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(opt.v)}
              className={cn(
                'ds-press flex w-full items-start gap-ds-3 rounded-ds-card bg-surface-card p-ds-3 text-left cursor-pointer',
                selected ? 'bw-bold border-ink' : 'bw-hair border-border'
              )}
            >
              <span
                aria-hidden
                className={cn(
                  'mt-[2px] flex size-5 flex-none items-center justify-center rounded-ds-full',
                  selected ? 'bw-bold border-ink' : 'bw-hair border-border'
                )}
              >
                {selected ? <span className="size-[10px] rounded-ds-full bg-ink" /> : null}
              </span>
              <span className="flex min-w-0 flex-col gap-[2px]">
                <span className="font-body text-[15px] font-extrabold text-ink">{opt.title}</span>
                <span className="font-body text-[13px] text-ink-muted">{opt.detail}</span>
              </span>
            </button>
          );
        })}
      </section>
    );
  }

  return (
    <section className="space-y-3 rounded-2xl border border-brand/30 bg-brand/5 p-5">
      <h2 className="inline-flex items-center gap-2 text-sm font-bold text-ink">
        <Gift className="size-4 text-brand" /> Use your credits
        <span className="font-normal text-muted-foreground">· {fmtCredits(balance)} available</span>
      </h2>
      <div className="space-y-2">
        {options.map((opt) => {
          const selected = value === opt.v;
          return (
            <button
              key={opt.v}
              type="button"
              onClick={() => onChange(opt.v)}
              className={cn(
                'flex w-full items-start gap-3 rounded-xl border bg-background px-4 py-3 text-left transition',
                selected ? 'border-brand' : 'border-border hover:border-brand/50'
              )}
            >
              <span
                aria-hidden
                className={cn(
                  'mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-2',
                  selected ? 'border-brand' : 'border-border'
                )}
              >
                {selected && <span className="size-2 rounded-full bg-brand" />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-ink">{opt.title}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{opt.detail}</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
