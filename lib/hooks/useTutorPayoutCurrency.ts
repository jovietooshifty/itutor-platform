'use client';
// The calling tutor's payout currency and today's CBTT rate (migration 260).
// Used for "≈ US$" previews on forward-looking figures such as prices;
// settled earnings use the rate frozen on each payout_ledger row instead.
//
// Plain fetch + a module cache rather than React Query: tutor pages are not
// wrapped in a QueryClientProvider.
import { useCallback, useEffect, useState } from 'react';

export interface TutorPayoutCurrency {
  currency: 'TTD' | 'USD';
  rate: { rate_date: string; ttd_per_usd: number } | null;
  /** USD_PAYOUTS_ENABLED on the server: whether a tutor may elect USD. */
  enabled: boolean;
  hasAccount: boolean;
  changedAt: string | null;
}

const FALLBACK: TutorPayoutCurrency = { currency: 'TTD', rate: null, enabled: false, hasAccount: false, changedAt: null };

const TTL_MS = 10 * 60 * 1000;
let cached: { value: TutorPayoutCurrency; at: number } | null = null;
let inflight: Promise<TutorPayoutCurrency> | null = null;
const listeners = new Set<(v: TutorPayoutCurrency) => void>();

async function load(force = false): Promise<TutorPayoutCurrency> {
  if (!force && cached && Date.now() - cached.at < TTL_MS) return cached.value;
  if (force) inflight = null;
  if (!inflight) {
    inflight = fetch('/api/tutor/payout-currency', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return FALLBACK;
        const json = await res.json();
        return {
          currency: json.currency === 'USD' ? 'USD' : 'TTD',
          rate: json.rate ? { rate_date: json.rate.rate_date, ttd_per_usd: Number(json.rate.ttd_per_usd) } : null,
          enabled: json.enabled === true,
          hasAccount: json.has_account === true,
          changedAt: json.changed_at ?? null,
        } as TutorPayoutCurrency;
      })
      .catch(() => FALLBACK)
      .then((value) => {
        cached = { value, at: Date.now() };
        inflight = null;
        listeners.forEach((l) => l(value));
        return value;
      });
  }
  return inflight;
}

/** "US$1 = TT$6.78 (CBTT, 28 Nov)". */
export function formatCbttRate(rate: { rate_date: string; ttd_per_usd: number }): string {
  const d = new Date(`${rate.rate_date}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  return `US$1 = TT$${rate.ttd_per_usd.toFixed(2)} (CBTT, ${d})`;
}

export function useTutorPayoutCurrency() {
  const [data, setData] = useState<TutorPayoutCurrency | null>(cached?.value ?? null);

  useEffect(() => {
    let alive = true;
    const l = (v: TutorPayoutCurrency) => {
      if (alive) setData(v);
    };
    listeners.add(l);
    load().then(l);
    return () => {
      alive = false;
      listeners.delete(l);
    };
  }, []);

  /** Re-fetch after a change (every mounted user of the hook updates). */
  const refresh = useCallback(() => load(true), []);

  const usdMode = data?.currency === 'USD' && !!data.rate;
  /** "≈ US$12.34" for a TTD amount, or null when the tutor is paid in TTD. */
  const approxUsdLabel = (ttd: number): string | null =>
    usdMode ? `≈ US$${(ttd / data!.rate!.ttd_per_usd).toFixed(2)}` : null;

  return {
    loaded: data !== null,
    currency: data?.currency ?? 'TTD',
    rate: data?.rate ?? null,
    enabled: data?.enabled ?? false,
    hasAccount: data?.hasAccount ?? false,
    changedAt: data?.changedAt ?? null,
    usdMode,
    approxUsdLabel,
    refresh,
  };
}
