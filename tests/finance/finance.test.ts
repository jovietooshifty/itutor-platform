import { describe, expect, it } from 'vitest';
import { formatPercent, formatTtd, roundTtd, splitByRate } from '@/lib/finance/money';
import { hashFinancePassword, verifyFinancePassword } from '@/lib/finance/password';
import { FINANCE_UNLOCK_MS, createUnlockToken, verifyUnlockToken } from '@/lib/finance/unlock';
import {
  type CommissionContext,
  applyProposal,
  earningsByMonth,
  parseProposal,
  previewProposal,
  resolveRate,
  toTtDate,
} from '@/lib/finance/commission';
import {
  buildLineDraft,
  dueDateFor,
  invoicePriceRef,
  invoiceSubscriptionId,
  isStripeTestKey,
  isTeamOrTestProfile,
  parseBaseAmount,
  shouldSkipSubscription,
} from '@/lib/finance/stripeSync';
import { paymentLineTone, subscriptionTone } from '@/lib/finance/status';

const T1 = '11111111-1111-1111-1111-111111111111';
const T2 = '22222222-2222-2222-2222-222222222222';

function ctx(rates: CommissionContext['rates'] = [], exempt: string[] = []): CommissionContext {
  return {
    rates,
    settings: new Map(exempt.map((id) => [id, { tutor_id: id, commission_exempt: true, on_hold: false }])),
  };
}

describe('money', () => {
  it('shows a dash instead of 0, TT$ with two decimals otherwise', () => {
    expect(formatTtd(0)).toBe('—');
    expect(formatTtd(null)).toBe('—');
    expect(formatTtd(0.001)).toBe('—');
    expect(formatTtd(1234.5)).toBe('TT$1,234.50');
    expect(formatTtd('250')).toBe('TT$250.00');
    expect(formatPercent(0)).toBe('—');
    expect(formatPercent(12.5)).toBe('12.5%');
  });

  it('splits a class price by rate to the cent', () => {
    expect(splitByRate(250, 10)).toEqual({ commission: 25, tutorAmount: 225 });
    expect(splitByRate(99.99, 15)).toEqual({ commission: 15, tutorAmount: 84.99 });
    expect(splitByRate(120, 0)).toEqual({ commission: 0, tutorAmount: 120 });
    expect(roundTtd(1.005)).toBe(1.01);
  });
});

describe('finance password', () => {
  it('verifies the right password and rejects others', () => {
    const h = hashFinancePassword('correct horse battery');
    expect(h.startsWith('scrypt:16384:8:1:')).toBe(true);
    expect(h).not.toContain('$');
    expect(verifyFinancePassword('correct horse battery', h)).toBe(true);
    expect(verifyFinancePassword('correct horse batterY', h)).toBe(false);
    expect(verifyFinancePassword('', h)).toBe(false);
    expect(verifyFinancePassword('correct horse battery', '')).toBe(false);
    expect(verifyFinancePassword('correct horse battery', 'garbage')).toBe(false);
  });

  it('refuses short passwords', () => {
    expect(() => hashFinancePassword('short')).toThrow();
  });
});

describe('finance unlock token', () => {
  const secrets = { serviceKey: 'svc', passwordHash: 'scrypt:1:1:1:a:b' };
  const user = 'aaaaaaaa-0000-0000-0000-000000000000';

  it('lasts 12 hours, for the same admin only', () => {
    const now = 1_800_000_000_000;
    const { token, expiresAt } = createUnlockToken(user, secrets, now);
    expect(expiresAt - now).toBe(FINANCE_UNLOCK_MS);
    expect(verifyUnlockToken(token, user, secrets, now + 1000).ok).toBe(true);
    expect(verifyUnlockToken(token, user, secrets, now + FINANCE_UNLOCK_MS + 1).ok).toBe(false);
    expect(verifyUnlockToken(token, 'someone-else', secrets, now).ok).toBe(false);
  });

  it('is invalidated by a new password hash and cannot be forged', () => {
    const now = 1_800_000_000_000;
    const { token } = createUnlockToken(user, secrets, now);
    expect(verifyUnlockToken(token, user, { ...secrets, passwordHash: 'new' }, now).ok).toBe(false);
    const [u, exp] = token.split('.');
    expect(verifyUnlockToken(`${u}.${Number(exp) + 999999}.${token.split('.')[2]}`, user, secrets, now).ok).toBe(false);
    expect(verifyUnlockToken(undefined, user, secrets, now).ok).toBe(false);
  });
});

describe('commission rate on a date', () => {
  const rates = [
    { tutor_id: null, rate_percent: 10, effective_from: '2026-01-01', created_at: '2026-01-01T00:00:00Z' },
    { tutor_id: null, rate_percent: 15, effective_from: '2026-07-01', created_at: '2026-06-01T00:00:00Z' },
    { tutor_id: T1, rate_percent: 5, effective_from: '2026-03-01', created_at: '2026-02-01T00:00:00Z' },
    { tutor_id: T1, rate_percent: null, effective_from: '2026-09-01', created_at: '2026-08-01T00:00:00Z' },
  ];

  it('is 0% until a rate is set', () => {
    expect(resolveRate(ctx(), T2, '2026-12-17')).toEqual({ rate: 0, source: 'none' });
    expect(resolveRate(ctx(rates), T2, '2025-12-31').rate).toBe(0);
  });

  it('uses the standard rate in effect on the day the student paid', () => {
    expect(resolveRate(ctx(rates), T2, '2026-06-30').rate).toBe(10);
    expect(resolveRate(ctx(rates), T2, '2026-07-01').rate).toBe(15);
  });

  it('uses a tutor own rate from its start date, and back to standard after a clear', () => {
    expect(resolveRate(ctx(rates), T1, '2026-02-28')).toEqual({ rate: 10, source: 'standard' });
    expect(resolveRate(ctx(rates), T1, '2026-08-15')).toEqual({ rate: 5, source: 'own' });
    expect(resolveRate(ctx(rates), T1, '2026-09-01')).toEqual({ rate: 15, source: 'standard' });
  });

  it('exempt is always 0%', () => {
    expect(resolveRate(ctx(rates, [T1]), T1, '2026-08-15')).toEqual({ rate: 0, source: 'exempt' });
  });

  it('a later save on the same start date wins', () => {
    const r = [
      { tutor_id: null, rate_percent: 10, effective_from: '2026-01-01', created_at: '2026-01-01T00:00:00Z' },
      { tutor_id: null, rate_percent: 12, effective_from: '2026-01-01', created_at: '2026-01-02T00:00:00Z' },
    ];
    expect(resolveRate(ctx(r), null, '2026-02-01').rate).toBe(12);
  });

  it('uses Trinidad dates (UTC-4)', () => {
    expect(toTtDate('2026-07-01T03:59:00Z')).toBe('2026-06-30');
    expect(toTtDate('2026-07-01T04:00:00Z')).toBe('2026-07-01');
  });
});

describe('commission proposals and preview', () => {
  it('validates input', () => {
    expect(typeof parseProposal({ kind: 'standard', ratePercent: 101, effectiveFrom: '2026-01-01' })).toBe('string');
    expect(typeof parseProposal({ kind: 'standard', ratePercent: 10, effectiveFrom: '2026-02-30' })).toBe('string');
    expect(typeof parseProposal({ kind: 'standard', ratePercent: 10.123, effectiveFrom: '2026-02-01' })).toBe('string');
    expect(parseProposal({ kind: 'standard', ratePercent: 12.5, effectiveFrom: '2026-02-01' })).toEqual({
      kind: 'standard',
      ratePercent: 12.5,
      effectiveFrom: '2026-02-01',
    });
    expect(parseProposal({ kind: 'tutor_rate', tutorId: T1, ratePercent: null, effectiveFrom: '2026-02-01' })).toMatchObject({
      ratePercent: null,
    });
  });

  it('previews tutors get vs iTutor keeps per month, now vs after', () => {
    const c = ctx([], [T2]);
    const subs = [
      { tutor_id: T1, class_price_ttd: 200 },
      { tutor_id: T1, class_price_ttd: 100 },
      { tutor_id: T2, class_price_ttd: 400 },
    ];
    const p = previewProposal(c, { kind: 'standard', ratePercent: 10, effectiveFrom: '2027-01-01' }, subs, '2026-12-17');
    expect(p.asOf).toBe('2027-01-01');
    expect(p.classPrices).toBe(700);
    expect(p.now).toEqual({ tutors: 700, itutor: 0 });
    // T1 pays 10% of 300; T2 is exempt.
    expect(p.after).toEqual({ tutors: 670, itutor: 30 });
    expect(p.tutors.find((t) => t.tutorId === T2)?.changed).toBe(false);
    expect(p.tutors.find((t) => t.tutorId === T1)).toMatchObject({ nowRate: 0, newRate: 10, newPay: 270 });
  });

  it('applyProposal does not mutate the current context', () => {
    const c = ctx();
    applyProposal(c, { kind: 'exempt', tutorId: T1, exempt: true });
    applyProposal(c, { kind: 'standard', ratePercent: 5, effectiveFrom: '2026-01-01' });
    expect(c.rates).toHaveLength(0);
    expect(c.settings.size).toBe(0);
  });

  it('earnings by month: class prices, tutor pay, iTutor keeps', () => {
    const rows = earningsByMonth([
      { paid_at: '2026-11-03T15:00:00Z', class_price_ttd: 200, tutor_amount_ttd: 180, payout_status: 'paid' },
      { paid_at: '2026-11-20T15:00:00Z', class_price_ttd: 100, tutor_amount_ttd: 90, payout_status: 'scheduled' },
      { paid_at: '2026-12-01T02:00:00Z', class_price_ttd: 100, tutor_amount_ttd: 100, payout_status: 'scheduled' },
      { paid_at: '2026-12-05T15:00:00Z', class_price_ttd: 999, tutor_amount_ttd: 999, payout_status: 'cancelled' },
    ]);
    // 2026-12-01T02:00Z is still 30 Nov in Trinidad.
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ month: '2026-11', classPrices: 400, tutorPay: 370, itutor: 30, lines: 3 });
  });
});

describe('stripe sync mapping', () => {
  it('runs only with a test key', () => {
    expect(isStripeTestKey('sk_test_abc')).toBe(true);
    expect(isStripeTestKey('rk_test_abc')).toBe(true);
    expect(isStripeTestKey('sk_live_abc')).toBe(false);
    expect(isStripeTestKey(undefined)).toBe(false);
  });

  it('skips incomplete or expired checkouts', () => {
    expect(shouldSkipSubscription('incomplete')).toBe(true);
    expect(shouldSkipSubscription('incomplete_expired')).toBe(true);
    expect(shouldSkipSubscription('active')).toBe(false);
    expect(shouldSkipSubscription('canceled')).toBe(false);
  });

  it('is due 14 days after the student paid (Trinidad date)', () => {
    expect(dueDateFor('2026-12-17T15:00:00Z')).toBe('2026-12-31');
    expect(dueDateFor('2026-12-18T02:00:00Z')).toBe('2026-12-31');
    expect(dueDateFor('2026-12-25T12:00:00Z')).toBe('2027-01-08');
  });

  it('pays the tutor the full class price minus the rate on the day paid', () => {
    const c = ctx([
      { tutor_id: null, rate_percent: 10, effective_from: '2026-12-01', created_at: '2026-11-01T00:00:00Z' },
    ]);
    const before = buildLineDraft({
      invoiceId: 'in_1',
      subscriptionId: 'sub_1',
      paidAtIso: '2026-11-30T12:00:00Z',
      amountPaidCents: 26310, // fee-inclusive amount the student paid
      priceBase: 250,
      subscriptionBase: 999,
      tutorId: T1,
      ctx: c,
    });
    expect(before).toMatchObject({
      student_paid_ttd: 263.1,
      class_price_ttd: 250,
      class_price_source: 'price_metadata',
      commission_rate_percent: 0,
      tutor_amount_ttd: 250,
      due_date: '2026-12-14',
    });
    const after = buildLineDraft({ ...{ invoiceId: 'in_2', subscriptionId: 'sub_1', paidAtIso: '2026-12-02T12:00:00Z', amountPaidCents: 26310, priceBase: 250, subscriptionBase: null, tutorId: T1 }, ctx: c });
    expect(after).toMatchObject({ commission_rate_percent: 10, commission_ttd: 25, tutor_amount_ttd: 225 });
  });

  it('falls back from price metadata to subscription metadata to amount paid', () => {
    const base = { invoiceId: 'in', subscriptionId: 's', paidAtIso: '2026-12-02T12:00:00Z', amountPaidCents: 12000, tutorId: null, ctx: ctx() };
    expect(buildLineDraft({ ...base, priceBase: null, subscriptionBase: 110 })).toMatchObject({
      class_price_ttd: 110,
      class_price_source: 'subscription_metadata',
    });
    expect(buildLineDraft({ ...base, priceBase: null, subscriptionBase: null })).toMatchObject({
      class_price_ttd: 120,
      class_price_source: 'amount_paid',
    });
    expect(parseBaseAmount('250')).toBe(250);
    expect(parseBaseAmount('')).toBeNull();
    expect(parseBaseAmount('abc')).toBeNull();
  });

  it('reads subscription and price from current and legacy invoice shapes', () => {
    const modern: any = {
      parent: { subscription_details: { subscription: 'sub_new', metadata: {} } },
      lines: { data: [{ pricing: { price_details: { price: 'price_1' } } }] },
    };
    const legacy: any = { subscription: 'sub_old', lines: { data: [{ price: { id: 'price_2', metadata: {} } }] } };
    expect(invoiceSubscriptionId(modern)).toBe('sub_new');
    expect(invoiceSubscriptionId(legacy)).toBe('sub_old');
    expect(invoicePriceRef(modern)).toBe('price_1');
    expect((invoicePriceRef(legacy) as any).id).toBe('price_2');
  });

  it('flags team and test accounts', () => {
    expect(isTeamOrTestProfile({ email: 'a@myitutor.com', role: 'student' })).toBe(true);
    expect(isTeamOrTestProfile({ email: 'a@gmail.com', role: 'student', is_dev_account: true })).toBe(true);
    expect(isTeamOrTestProfile({ email: 'a@gmail.com', role: 'admin' })).toBe(true);
    expect(isTeamOrTestProfile({ email: 'a@gmail.com', role: 'student' })).toBe(false);
  });
});

describe('row colours', () => {
  const now = Date.parse('2026-12-17T16:00:00Z');
  it('payment lines: red overdue or due today, amber within 7 days, blue later, green paid, grey cancelled', () => {
    expect(paymentLineTone({ payout_status: 'scheduled', due_date: '2026-12-16' }, now).tone).toBe('red');
    expect(paymentLineTone({ payout_status: 'scheduled', due_date: '2026-12-17' }, now)).toEqual({ tone: 'red', label: 'Due today' });
    expect(paymentLineTone({ payout_status: 'scheduled', due_date: '2026-12-18' }, now).tone).toBe('amber');
    expect(paymentLineTone({ payout_status: 'scheduled', due_date: '2026-12-24' }, now).tone).toBe('amber');
    expect(paymentLineTone({ payout_status: 'scheduled', due_date: '2026-12-25' }, now).tone).toBe('blue');
    expect(paymentLineTone({ payout_status: 'scheduled', due_date: '2026-12-25' }, now, { onHold: true })).toEqual({ tone: 'amber', label: 'On hold' });
    expect(paymentLineTone({ payout_status: 'in_batch', due_date: '2026-12-16' }, now)).toEqual({ tone: 'red', label: 'Payout prepared' });
    expect(paymentLineTone({ payout_status: 'scheduled', due_date: '2027-01-10' }, now).tone).toBe('blue');
    expect(paymentLineTone({ payout_status: 'paid', due_date: '2026-12-01' }, now).tone).toBe('green');
    expect(paymentLineTone({ payout_status: 'cancelled', due_date: '2026-12-01' }, now).tone).toBe('grey');
  });

  it('subscriptions', () => {
    const base = { status: 'active', cancel_at_period_end: false, current_period_end: '2027-01-30T00:00:00Z' };
    expect(subscriptionTone(base, now).tone).toBe('blue');
    expect(subscriptionTone({ ...base, current_period_end: '2026-12-20T00:00:00Z' }, now).tone).toBe('amber');
    expect(subscriptionTone({ ...base, status: 'past_due' }, now).tone).toBe('red');
    expect(subscriptionTone({ ...base, cancel_at_period_end: true }, now).tone).toBe('grey');
  });
});
