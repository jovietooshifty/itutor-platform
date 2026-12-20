'use client';

import { formatMoney } from '@/lib/finance/money';

/** "TT$450.00 (2 payouts) and US$66.80 (1 payout)" from a pay-lines response. */
export function describeBatches(batches: { currency: string; total: number; payouts: number }[] | undefined): string {
  return (batches ?? [])
    .map((b) => `${formatMoney(b.total, b.currency) === '—' ? `${b.currency} 0.00` : formatMoney(b.total, b.currency)} (${b.payouts} payout${b.payouts === 1 ? '' : 's'})`)
    .join(' and ');
}

/**
 * fetch() for /api/admin/finance/*. If the 12-hour unlock has run out the
 * server answers 423; reloading lets the server-side gate show the unlock form.
 */
export async function financeFetch<T = any>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    cache: 'no-store',
  });
  if (res.status === 423) {
    window.location.reload();
    throw new Error('Finance is locked');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
  return body as T;
}
