'use client';

// A coupon link is /student/explore/<groupId>?coupon=CODE. The code has to
// survive the trip through sign-in or sign-up (which can open a new tab when
// the family confirms their email), so it is remembered per class in
// localStorage for a week as well as passed along in the redirect.

import { useEffect, useState } from 'react';

const KEY = (groupId: string) => `itutor:coupon:${groupId}`;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CODE_RE = /^[A-Z0-9-]{4,24}$/;

export function rememberCoupon(groupId: string, code: string) {
  try {
    localStorage.setItem(KEY(groupId), JSON.stringify({ code, at: Date.now() }));
  } catch {
    /* private mode / blocked storage: the URL still carries it */
  }
}

export function forgetCoupon(groupId: string) {
  try {
    localStorage.removeItem(KEY(groupId));
  } catch {
    /* ignore */
  }
}

function storedCoupon(groupId: string): string | null {
  try {
    const raw = localStorage.getItem(KEY(groupId));
    if (!raw) return null;
    const v = JSON.parse(raw) as { code?: string; at?: number };
    if (!v.code || !v.at || Date.now() - v.at > TTL_MS) {
      localStorage.removeItem(KEY(groupId));
      return null;
    }
    return CODE_RE.test(v.code) ? v.code : null;
  } catch {
    return null;
  }
}

/** The coupon for this class: from ?coupon= (and remembered), else remembered. */
export function useCouponCode(groupId: string | undefined): [string | null, () => void] {
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    if (!groupId || typeof window === 'undefined') return;
    const fromUrl = (new URLSearchParams(window.location.search).get('coupon') ?? '').trim().toUpperCase();
    if (fromUrl && CODE_RE.test(fromUrl)) {
      rememberCoupon(groupId, fromUrl);
      setCode(fromUrl);
    } else {
      setCode(storedCoupon(groupId));
    }
  }, [groupId]);
  const clear = () => {
    if (groupId) forgetCoupon(groupId);
    setCode(null);
  };
  return [code, clear];
}

export interface PriceQuote {
  base_price: number;
  pricing_model: string | null;
  one_time: boolean;
  best: {
    promotion_id: string;
    kind: string;
    source: 'coupon' | 'scholarship' | 'personal' | 'promotion';
    price: number;
    discount_percent: number;
    duration_months: number | null;
    expires_at: string | null;
  } | null;
  coupon: { code: string; status: string; message: string | null } | null;
}

/** The price the family will be charged (/api/groups/[id]/price-quote). */
export function usePriceQuote(
  groupId: string | undefined,
  opts: { coupon?: string | null; childId?: string | null; enabled?: boolean; refreshKey?: unknown } = {}
): PriceQuote | null {
  const [quote, setQuote] = useState<PriceQuote | null>(null);
  const { coupon, childId, enabled = true, refreshKey } = opts;
  useEffect(() => {
    if (!groupId || !enabled) {
      setQuote(null);
      return;
    }
    let cancelled = false;
    const qs = new URLSearchParams();
    if (coupon) qs.set('coupon', coupon);
    if (childId) qs.set('childId', childId);
    fetch(`/api/groups/${groupId}/price-quote${qs.toString() ? `?${qs}` : ''}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!cancelled) setQuote(j as PriceQuote | null);
      })
      .catch(() => {
        if (!cancelled) setQuote(null);
      });
    return () => {
      cancelled = true;
    };
  }, [groupId, coupon, childId, enabled, refreshKey]);
  return quote;
}
