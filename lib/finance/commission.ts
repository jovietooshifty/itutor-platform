// Commission rules for Finance (new).
//
// The rate for a tutor on a date (the date the student paid):
//   1. tutor is Exempt                         -> 0%
//   2. the tutor's own rate in effect that day -> that %
//      (a tutor row with rate NULL means "standard again from this date")
//   3. the standard rate in effect that day    -> that %
//   4. nothing set yet                         -> 0%
// "In effect" = the row with the latest effective_from on or before the date;
// ties go to the row added last.
//
// A rate change recalculates only lines still 'scheduled'. Lines in a batch
// or paid out are frozen here AND by a trigger in migration 314.

import { roundTtd, splitByRate } from './money';

export type RateRow = {
  id?: string;
  tutor_id: string | null;
  rate_percent: number | null;
  effective_from: string; // YYYY-MM-DD
  created_at: string;
};

export type TutorSettingRow = {
  tutor_id: string;
  commission_exempt: boolean;
  on_hold: boolean;
};

export type CommissionContext = {
  rates: RateRow[];
  settings: Map<string, TutorSettingRow>;
};

export type RateSource = 'exempt' | 'own' | 'standard' | 'none';

/** YYYY-MM-DD in Trinidad time (UTC-4 all year, no DST). */
export function toTtDate(input: string | number | Date): string {
  const ms = input instanceof Date ? input.getTime() : typeof input === 'number' ? input : Date.parse(input);
  return new Date(ms - 4 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function isValidDateString(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function isValidRate(n: unknown): n is number {
  return (
    typeof n === 'number' &&
    Number.isFinite(n) &&
    n >= 0 &&
    n <= 100 &&
    Math.abs(n * 100 - Math.round(n * 100)) < 1e-9
  );
}

function latestOnOrBefore(rows: RateRow[], date: string): RateRow | null {
  let best: RateRow | null = null;
  for (const r of rows) {
    if (r.effective_from > date) continue;
    if (
      !best ||
      r.effective_from > best.effective_from ||
      (r.effective_from === best.effective_from && r.created_at > best.created_at)
    ) {
      best = r;
    }
  }
  return best;
}

export function standardRateOn(ctx: CommissionContext, date: string): number {
  const row = latestOnOrBefore(
    ctx.rates.filter((r) => r.tutor_id === null),
    date
  );
  return row?.rate_percent != null ? Number(row.rate_percent) : 0;
}

export function resolveRate(
  ctx: CommissionContext,
  tutorId: string | null,
  date: string
): { rate: number; source: RateSource } {
  if (tutorId && ctx.settings.get(tutorId)?.commission_exempt) {
    return { rate: 0, source: 'exempt' };
  }
  if (tutorId) {
    const own = latestOnOrBefore(
      ctx.rates.filter((r) => r.tutor_id === tutorId),
      date
    );
    if (own && own.rate_percent != null) {
      return { rate: Number(own.rate_percent), source: 'own' };
    }
  }
  const std = latestOnOrBefore(
    ctx.rates.filter((r) => r.tutor_id === null),
    date
  );
  if (std && std.rate_percent != null) return { rate: Number(std.rate_percent), source: 'standard' };
  return { rate: 0, source: 'none' };
}

/** The tutor's own rate row currently or next in effect, for display. */
export function ownRateInfo(ctx: CommissionContext, tutorId: string, today: string) {
  const rows = ctx.rates.filter((r) => r.tutor_id === tutorId);
  const current = latestOnOrBefore(rows, today);
  const upcoming = rows
    .filter((r) => r.effective_from > today)
    .sort((a, b) => (a.effective_from < b.effective_from ? -1 : a.effective_from > b.effective_from ? 1 : 0))[0] ?? null;
  return {
    current: current && current.rate_percent != null ? current : null,
    upcoming,
  };
}

// ---------------------------------------------------------------------
// Proposals (preview before saving)
// ---------------------------------------------------------------------

export type CommissionProposal =
  | { kind: 'standard'; ratePercent: number; effectiveFrom: string }
  | { kind: 'tutor_rate'; tutorId: string; ratePercent: number | null; effectiveFrom: string }
  | { kind: 'exempt'; tutorId: string; exempt: boolean };

export function parseProposal(body: any): CommissionProposal | string {
  if (!body || typeof body !== 'object') return 'Missing change';
  if (body.kind === 'standard') {
    const rate = Number(body.ratePercent);
    if (!isValidRate(rate)) return 'Rate must be between 0 and 100, with at most 2 decimals';
    if (!isValidDateString(body.effectiveFrom)) return 'Choose a valid start date';
    return { kind: 'standard', ratePercent: rate, effectiveFrom: body.effectiveFrom };
  }
  if (body.kind === 'tutor_rate') {
    if (typeof body.tutorId !== 'string' || !body.tutorId) return 'Missing tutor';
    if (!isValidDateString(body.effectiveFrom)) return 'Choose a valid start date';
    if (body.ratePercent === null) {
      return { kind: 'tutor_rate', tutorId: body.tutorId, ratePercent: null, effectiveFrom: body.effectiveFrom };
    }
    const rate = Number(body.ratePercent);
    if (!isValidRate(rate)) return 'Rate must be between 0 and 100, with at most 2 decimals';
    return { kind: 'tutor_rate', tutorId: body.tutorId, ratePercent: rate, effectiveFrom: body.effectiveFrom };
  }
  if (body.kind === 'exempt') {
    if (typeof body.tutorId !== 'string' || !body.tutorId) return 'Missing tutor';
    if (typeof body.exempt !== 'boolean') return 'Missing exempt value';
    return { kind: 'exempt', tutorId: body.tutorId, exempt: body.exempt };
  }
  return 'Unknown change';
}

/** The context as it would be after the proposal is saved. */
export function applyProposal(ctx: CommissionContext, p: CommissionProposal): CommissionContext {
  // Sorts after every real row, so it wins a same-day tie like a new save would.
  const createdAt = '9999-12-31T00:00:00.000Z';
  if (p.kind === 'standard') {
    return {
      ...ctx,
      rates: [...ctx.rates, { tutor_id: null, rate_percent: p.ratePercent, effective_from: p.effectiveFrom, created_at: createdAt }],
    };
  }
  if (p.kind === 'tutor_rate') {
    return {
      ...ctx,
      rates: [...ctx.rates, { tutor_id: p.tutorId, rate_percent: p.ratePercent, effective_from: p.effectiveFrom, created_at: createdAt }],
    };
  }
  const settings = new Map(ctx.settings);
  const prev = settings.get(p.tutorId);
  settings.set(p.tutorId, {
    tutor_id: p.tutorId,
    commission_exempt: p.exempt,
    on_hold: prev?.on_hold ?? false,
  });
  return { ...ctx, settings };
}

export type MonthlySub = { tutor_id: string | null; class_price_ttd: number };

export type PreviewTutor = {
  tutorId: string | null;
  classPrices: number;
  nowRate: number;
  newRate: number;
  nowPay: number;
  newPay: number;
  changed: boolean;
};

export type CommissionPreview = {
  /** Date the comparison is made for: the later of today and the start date. */
  asOf: string;
  classPrices: number;
  now: { tutors: number; itutor: number };
  after: { tutors: number; itutor: number };
  tutors: PreviewTutor[];
};

/**
 * What tutors would get and what iTutor would keep per month, from the
 * monthly class prices of active subscriptions, now vs. after the change.
 */
export function previewProposal(
  ctx: CommissionContext,
  p: CommissionProposal,
  subs: MonthlySub[],
  today: string
): CommissionPreview {
  const asOf = p.kind !== 'exempt' && p.effectiveFrom > today ? p.effectiveFrom : today;
  const next = applyProposal(ctx, p);

  const byTutor = new Map<string | null, number>();
  for (const s of subs) {
    byTutor.set(s.tutor_id, roundTtd((byTutor.get(s.tutor_id) ?? 0) + Number(s.class_price_ttd || 0)));
  }

  const tutors: PreviewTutor[] = [];
  let classPrices = 0;
  let nowTutors = 0;
  let newTutors = 0;
  for (const [tutorId, prices] of Array.from(byTutor.entries())) {
    const nowRate = resolveRate(ctx, tutorId, asOf).rate;
    const newRate = resolveRate(next, tutorId, asOf).rate;
    const nowPay = splitByRate(prices, nowRate).tutorAmount;
    const newPay = splitByRate(prices, newRate).tutorAmount;
    classPrices = roundTtd(classPrices + prices);
    nowTutors = roundTtd(nowTutors + nowPay);
    newTutors = roundTtd(newTutors + newPay);
    tutors.push({ tutorId, classPrices: prices, nowRate, newRate, nowPay, newPay, changed: nowRate !== newRate });
  }
  tutors.sort((a, b) => Number(b.changed) - Number(a.changed) || b.classPrices - a.classPrices);

  return {
    asOf,
    classPrices,
    now: { tutors: nowTutors, itutor: roundTtd(classPrices - nowTutors) },
    after: { tutors: newTutors, itutor: roundTtd(classPrices - newTutors) },
    tutors,
  };
}

// ---------------------------------------------------------------------
// Earnings per month (from payment lines)
// ---------------------------------------------------------------------

export type LineForEarnings = {
  paid_at: string;
  class_price_ttd: number;
  tutor_amount_ttd: number;
  payout_status: string;
  /** Class-price part of refunds (migration 316). */
  refunded_class_ttd?: number;
};

export function earningsByMonth(lines: LineForEarnings[]) {
  const m = new Map<string, { month: string; classPrices: number; tutorPay: number; itutor: number; lines: number }>();
  for (const l of lines) {
    if (l.payout_status === 'cancelled') continue;
    const month = toTtDate(l.paid_at).slice(0, 7);
    const row = m.get(month) ?? { month, classPrices: 0, tutorPay: 0, itutor: 0, lines: 0 };
    row.classPrices = roundTtd(row.classPrices + Number(l.class_price_ttd || 0) - Number(l.refunded_class_ttd || 0));
    row.tutorPay = roundTtd(row.tutorPay + Number(l.tutor_amount_ttd || 0));
    row.itutor = roundTtd(row.classPrices - row.tutorPay);
    row.lines += 1;
    m.set(month, row);
  }
  return Array.from(m.values()).sort((a, b) => (a.month < b.month ? 1 : -1));
}
