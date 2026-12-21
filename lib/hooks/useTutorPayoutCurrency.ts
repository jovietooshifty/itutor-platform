'use client';
// USD payouts are not part of this release (migration 260 is not on production),
// so every tutor is paid in TTD and there is no rate to show. This keeps the hook's
// shape so the screens that read it need no change, and it makes NO network call.
// It reports "loaded, TTD, USD not offered", which also keeps the payout-account
// sheet's currency picker hidden. Restore the fetching version from git history
// (commit 3567154c and earlier) when USD payouts ship.

export interface TutorPayoutCurrency {
  currency: 'TTD' | 'USD';
  rate: { rate_date: string; ttd_per_usd: number } | null;
  enabled: boolean;
  hasAccount: boolean;
  changedAt: string | null;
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

const NO_USD = {
  loaded: true,
  currency: 'TTD' as 'TTD' | 'USD',
  rate: null as { rate_date: string; ttd_per_usd: number } | null,
  enabled: false,
  hasAccount: false,
  changedAt: null as string | null,
  usdMode: false,
  approxUsdLabel: (_ttd: number): string | null => null,
  refresh: async (): Promise<void> => {},
};

export function useTutorPayoutCurrency() {
  return NO_USD;
}
