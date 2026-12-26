// =====================================================
// PROCESSING-FEE GROSS-UP
// =====================================================
// The fee is ADDED ON TOP of the tutor's set price: the tutor keeps
// their base amount, and the student pays the grossed-up total so
// the processor's cut cancels out exactly.
//
// NOTE: the rates are intentionally HARD-CODED, not read from
// environment variables: a stale value left in the Vercel dashboard
// once silently overrode the correct rate and undercharged the fee.
// Change the rate here (one redeploy) so it can never drift between
// environments.
// =====================================================

const USD_TO_TTD_RATE = 6.8; // TT$ per US$1 — update if the rate moves

function usdToTtd(usd: number): number {
  return Math.round(usd * USD_TO_TTD_RATE * 100) / 100;
}

export type PaymentProvider = 'stripe';

type FeeSchedule = {
  percentageFee: number;
  fixedFeeTtd: number;
};

// -----------------------------------------------------------------
// Stripe: US account, settles USD, presents TTD.
// -----------------------------------------------------------------
//   2.9%  + US$0.30   card processing
// + 1.0%              currency conversion (TTD presented, USD settled)
// = 3.9%  + US$0.30
//
// MEASURED 2026-07-30 against the account. A TT$108.44 charge settled as
// US$16.07 (fx 0.148191) and Stripe took TWO fees:
//     US$0.77  "Stripe processing fees"      = 2.9% + $0.30  exactly
//     US$0.16  "Stripe currency conversion"  = 1.0%          exactly
//
// The rate was briefly 2.9% + $0.30 — the headline card rate — which
// omitted the conversion fee and so under-collected by ~1% of every
// charge, with the platform silently absorbing it. Both measured
// components are now covered.
//
// STILL UNKNOWN: Stripe's international-card surcharge (~1.5%). The
// probe used a US test card, so it never applied — but iTutor's students
// hold T&T cards, which ARE international to a US account. If that
// surcharge does apply in practice, this under-collects by a further
// ~1.5% and fee_variance_ttd will go negative on real charges:
//     SELECT count(*), avg(fee_variance_ttd), sum(fee_variance_ttd)
//     FROM payments WHERE provider='stripe' AND fee_variance_ttd IS NOT NULL;
// Raise to 0.054 if that's what the live data shows. Deliberately NOT
// assumed up-front, since guessing high overcharges every student.
// Kept as separate constants so checkout can show WHAT the fee is made of,
// not just a single opaque number. They must sum to STRIPE_PERCENTAGE_FEE.
const STRIPE_CARD_RATE       = 0.029; // Stripe card processing
const STRIPE_CONVERSION_RATE = 0.010; // TTD presented, USD settled
const STRIPE_PERCENTAGE_FEE  = STRIPE_CARD_RATE + STRIPE_CONVERSION_RATE;
const STRIPE_FIXED_FEE_USD   = 0.30;
const STRIPE_FIXED_FEE_TTD  = usdToTtd(STRIPE_FIXED_FEE_USD); // ≈ TT$2.04

const FEE_SCHEDULES: Record<PaymentProvider, FeeSchedule> = {
  stripe: {
    percentageFee: STRIPE_PERCENTAGE_FEE,
    fixedFeeTtd: STRIPE_FIXED_FEE_TTD,
  },
};

/** One component of the processing fee, for display at checkout. */
export interface FeeComponent {
  label: string;
  /** Percentage as a fraction (0.029), or null for a flat charge. */
  rate: number | null;
  amountTtd: number;
}

export function calculateGrossAmountForProvider(
  baseAmountTtd: number,
  provider: PaymentProvider
): {
  baseAmount: number;
  processingFee: number;
  grossAmount: number;
  feeRate: number;
  fixedFee: number;
  breakdown: FeeComponent[];
} {
  const { percentageFee, fixedFeeTtd } = FEE_SCHEDULES[provider];

  const gross = (baseAmountTtd + fixedFeeTtd) / (1 - percentageFee);
  const grossAmount = Math.round(gross * 100) / 100;
  const processingFee = Math.round((grossAmount - baseAmountTtd) * 100) / 100;

  // The components are charged against the GROSS, which is exactly why the
  // gross-up formula divides by (1 - pct): gross*pct + fixed === gross - base.
  // So these sub-amounts sum to processingFee rather than approximating it.
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const breakdown: FeeComponent[] = [
    {
      label: 'Card processing',
      rate: STRIPE_CARD_RATE,
      amountTtd: round2(grossAmount * STRIPE_CARD_RATE),
    },
    {
      label: 'Currency conversion',
      rate: STRIPE_CONVERSION_RATE,
      amountTtd: round2(grossAmount * STRIPE_CONVERSION_RATE),
    },
    {
      label: `Fixed fee (US$${STRIPE_FIXED_FEE_USD.toFixed(2)})`,
      rate: null,
      amountTtd: fixedFeeTtd,
    },
  ];

  // Rounding each component can leave a cent unaccounted for. Absorb it into
  // the largest line so the parts always sum to the total the student pays —
  // a breakdown that doesn't add up is worse than no breakdown.
  const drift = round2(processingFee - breakdown.reduce((s, c) => s + c.amountTtd, 0));
  if (drift !== 0 && breakdown.length > 0) {
    const biggest = breakdown.reduce((a, b) => (b.amountTtd > a.amountTtd ? b : a));
    biggest.amountTtd = round2(biggest.amountTtd + drift);
  }

  return {
    baseAmount: baseAmountTtd,
    processingFee,
    grossAmount,
    feeRate: percentageFee,
    fixedFee: fixedFeeTtd,
    breakdown,
  };
}

/**
 * Inverse of calculateGrossAmountForProvider: the base a gross charge was
 * built from. Exact to the cent for any gross produced by that function under
 * the same schedule (its rounding error is below half a cent).
 */
export function baseFromGrossForProvider(grossTtd: number, provider: PaymentProvider): number {
  const { percentageFee, fixedFeeTtd } = FEE_SCHEDULES[provider];
  return Math.max(0, Math.round((grossTtd * (1 - percentageFee) - fixedFeeTtd) * 100) / 100);
}

// Refund always returns base amount only —
// processing fee is non-refundable (shown clearly at checkout)
export function calculateRefundAmount(baseAmountTtd: number): number {
  return baseAmountTtd;
}
