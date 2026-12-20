import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryDb, idGen } from './memoryRepo';
import { markPayoutsSent, payAmount, payDueForTutors, payLines } from '@/lib/finance/payoutService';
import { PayoutError, planLinesPayout } from '@/lib/finance/payouts';
import { autoMatch, parseMercuryCsv } from '@/lib/finance/mercury';
import { bankFromAccount } from '@/lib/finance/bankDetails';
import { usdFigures } from '@/lib/finance/stripeSync';
import { manualPaymentLine } from '@/lib/finance/manualPayments';

const TT = 'tutor-tt';
const US = 'tutor-us';
const ME = { id: 'admin-1', email: 'admin@myitutor.com' };
const TODAY = '2026-12-19';

let db: MemoryDb;
let env: { today: string; newId: () => string };

beforeEach(() => {
  db = new MemoryDb();
  env = { today: TODAY, newId: idGen() };
  db.tutors.set(TT, { name: 'Tina TTD', bank: { TTD: '1111', USD: null } });
  db.tutors.set(US, { name: 'Uma USD', bank: { TTD: '2222', USD: '2222' } });
  db.addLine({ id: 't1', tutor_id: TT, due_date: '2026-12-15', owed_amount: 225 });
  db.addLine({ id: 't2', tutor_id: TT, due_date: '2026-12-22', owed_amount: 225 });
  db.addLine({ id: 'u1', tutor_id: US, due_date: '2026-12-16', owed_amount: 33.4, currency: 'USD' });
  db.addLine({ id: 'u2', tutor_id: US, due_date: '2026-12-23', owed_amount: 33.4, currency: 'USD' });
});

describe('currency split', () => {
  it('"Pay selected" with TTD and USD lines makes one batch per currency, never summed', async () => {
    const plan = await payLines(db.repo(), ME, ['t1', 't2', 'u1', 'u2'], env);
    expect(plan.batches.map((b) => [b.currency, b.total, b.payout_count])).toEqual([
      ['TTD', 450, 1],
      ['USD', 66.8, 1],
    ]);
    for (const p of plan.payouts) {
      const batch = plan.batches.find((b) => b.id === p.batch_id)!;
      expect(batch.currency).toBe(p.currency);
    }
    const usdCsv = plan.batches.find((b) => b.currency === 'USD')!.csv_content;
    expect(usdCsv).toContain(',****2222,,66.80,');
  });

  it('"Pay everything due" splits by currency too', async () => {
    const plan = await payDueForTutors(db.repo(), ME, [TT, US], env);
    expect(plan.batches.map((b) => b.currency).sort()).toEqual(['TTD', 'USD']);
  });

  it('a part payment only takes lines in its own currency', async () => {
    db.addLine({ id: 'u3', tutor_id: US, due_date: '2026-12-01', owed_amount: 500 }); // a TTD line for the USD tutor
    const plan = await payAmount(db.repo(), ME, { kind: 'part', tutorId: US, currency: 'USD', amount: 40 }, env);
    expect(plan.allocations.map((a) => [a.line_id, a.amount])).toEqual([
      ['u1', 33.4],
      ['u2', 6.6],
    ]);
    expect(plan.payouts[0].currency).toBe('USD');
  });

  it('advances are kept per currency', async () => {
    const one = await payAmount(db.repo(), ME, { kind: 'one_off', tutorId: US, currency: 'USD', amount: 100 }, env);
    await markPayoutsSent(db.repo(), ME, [one.payouts[0].id], TODAY, env);
    expect(db.advanceBalance(US, 'USD')).toBe(33.2);
    expect(db.advanceBalance(US, 'TTD')).toBe(0);
  });
});

describe('one currency per batch', () => {
  it('the database refuses a payout in a batch of another currency', () => {
    const plan = planLinesPayout(Array.from(db.lines.values()).filter((l) => l.id === 't1'), {
      newId: idGen('x'),
      today: TODAY,
      tutors: db.tutors,
      advances: new Map(),
    });
    plan.batches[0].currency = 'USD';
    expect(() => db.commit(plan, ME)).toThrow(/one currency/);
  });

  it('a TTD line cannot be paid in a USD payout', () => {
    const plan = planLinesPayout([db.lines.get('t1')!], { newId: idGen('y'), today: TODAY, tutors: db.tutors, advances: new Map() });
    plan.payouts[0].currency = 'USD';
    plan.batches[0].currency = 'USD';
    expect(() => db.commit(plan, ME)).toThrow(/cannot be paid in a USD payout/);
  });
});

describe('missing USD amount', () => {
  beforeEach(() => db.addLine({ id: 'u9', tutor_id: US, due_date: '2026-12-10', owed_amount: null, currency: 'USD' }));

  it('blocks paying the line', async () => {
    await expect(payLines(db.repo(), ME, ['u9'], env)).rejects.toThrow(/USD amount missing/);
    await expect(payLines(db.repo(), ME, ['u1', 'u9'], env)).rejects.toThrow(PayoutError);
    expect(db.payouts.size).toBe(0);
  });

  it('is left out of "Pay everything due" so the rest can still be paid', async () => {
    const plan = await payDueForTutors(db.repo(), ME, [US], env);
    expect(plan.allocations.map((a) => a.line_id).sort()).toEqual(['u1', 'u2']);
  });

  it('USD comes only from what Stripe settled; nothing means missing', () => {
    expect(usdFigures({ studentPaidTtd: 263.1, classPriceTtd: 250, ratePercent: 10, settledUsd: null })).toEqual({
      student_paid_usd: null,
      class_price_usd: null,
      commission_usd: null,
      tutor_amount_usd: null,
    });
    expect(usdFigures({ studentPaidTtd: 263.1, classPriceTtd: 250, ratePercent: 10, settledUsd: 38.75 })).toEqual({
      student_paid_usd: 38.75,
      class_price_usd: 36.82,
      commission_usd: 3.68,
      tutor_amount_usd: 33.14,
    });
  });
});

describe('bank-detail check', () => {
  it('refuses to prepare a payout with no bank details for its currency, and says what is missing', async () => {
    await expect(payAmount(db.repo(), ME, { kind: 'one_off', tutorId: TT, currency: 'USD', amount: 10 }, env)).rejects.toThrow(
      /no USD bank details/
    );
    db.tutors.set(TT, { name: 'Tina TTD', bank: { TTD: null, USD: null } });
    await expect(payLines(db.repo(), ME, ['t1'], env)).rejects.toThrow(/Tina TTD has no TTD bank details/);
    expect(db.payouts.size).toBe(0);
  });

  it('a payout made elsewhere is still recorded (the money has already gone)', async () => {
    db.tutors.set(TT, { name: 'Tina TTD', bank: { TTD: null, USD: null } });
    const plan = await payAmount(db.repo(), ME, { kind: 'recorded', tutorId: TT, currency: 'TTD', amount: 225, method: 'cash', paidOn: TODAY }, env);
    expect(plan.payouts[0].status).toBe('sent');
  });

  it('reads what is missing from the tutor’s account, last 4 digits only', () => {
    expect(bankFromAccount(null).TTD.missing).toBe('no bank account on file');
    expect(bankFromAccount({ payout_account_identifier: '', bank_name: 'RBC' }).TTD.missing).toBe('account number');
    expect(bankFromAccount({ payout_account_identifier: '123456789', bank_name: '' }).TTD.missing).toBe('bank name');
    const ok = bankFromAccount({ payout_account_identifier: '12-3456-789', bank_name: 'RBC', payout_currency: 'TTD' });
    expect(ok.TTD).toEqual({ last4: '6789', missing: null, bankName: 'RBC' });
    expect(ok.USD.missing).toMatch(/not confirmed/);
    expect(bankFromAccount({ payout_account_identifier: '12-3456-789', bank_name: 'RBC', payout_currency: 'USD' }).USD.last4).toBe('6789');
  });
});

describe('Mercury matching', () => {
  const csv = [
    'Date (UTC),Description,Amount,Status,Reference,Original Currency',
    '12-18-2026,STRIPE TRANSFER,38.75,Sent,ST-1,USD',
    '12/19/2026,Bank transfer J. Smith,"1,200.00",Sent,,USD',
    '12/19/2026,Failed thing,99.00,Failed,,USD',
    '12/20/2026,Card payment,-15.00,Sent,,USD',
    '12/21/2026,STRIPE TRANSFER,38.75,Sent,ST-2,USD',
  ].join('\n');

  it('reads a Mercury export, skips failed rows and recognises repeats', () => {
    const r = parseMercuryCsv(csv);
    expect(r.error).toBeUndefined();
    expect(r.skipped).toBe(1);
    expect(r.txns.map((t) => [t.postedDate, t.amount])).toEqual([
      ['2026-12-18', 38.75],
      ['2026-12-19', 1200],
      ['2026-12-20', -15],
      ['2026-12-21', 38.75],
    ]);
    expect(new Set(r.txns.map((t) => t.hash)).size).toBe(4);
    expect(parseMercuryCsv(csv).txns[0].hash).toBe(r.txns[0].hash);
    expect(parseMercuryCsv('Foo,Bar\n1,2').error).toMatch(/Date and Amount/);
  });

  it('matches by amount and date, one to one, closest date first, never before payment', () => {
    const deposits = parseMercuryCsv(csv).txns.map((t, i) => ({ id: `d${i}`, postedDate: t.postedDate, amount: t.amount, currency: t.currency }));
    const matches = autoMatch(
      [
        { id: 'p1', paidDate: '2026-12-17', candidates: [{ currency: 'USD', amount: 38.75 }] },
        { id: 'p2', paidDate: '2026-12-20', candidates: [{ currency: 'USD', amount: 38.75 }] },
        { id: 'p3', paidDate: '2026-12-19', candidates: [{ currency: 'USD', amount: 1200 }] },
        { id: 'p4', paidDate: '2026-12-22', candidates: [{ currency: 'USD', amount: 38.75 }] },
        { id: 'p5', paidDate: '2026-12-19', candidates: [{ currency: 'TTD', amount: 1200 }] },
      ],
      deposits
    );
    expect(matches.sort((a, b) => a.paymentId.localeCompare(b.paymentId))).toEqual([
      { paymentId: 'p1', depositId: 'd0' },
      { paymentId: 'p2', depositId: 'd3' },
      { paymentId: 'p3', depositId: 'd1' },
    ]);
  });
});

describe('manual student payment', () => {
  it('creates a line due 14 days from the date received, in the tutor’s currency', () => {
    const l = manualPaymentLine({
      id: 'm1',
      amount: 300,
      currency: 'TTD',
      receivedOn: '2026-12-10',
      tutorCurrency: 'TTD',
      rate: 10,
      payByDays: 14,
    });
    expect(l).toMatchObject({
      stripe_invoice_id: 'manual_m1',
      source: 'manual',
      due_date: '2026-12-24',
      currency: 'TTD',
      class_price_ttd: 300,
      tutor_amount_ttd: 270,
      tutor_amount_usd: null,
    });
  });

  it('paid in TTD to a USD tutor: the USD amount is missing, never converted', () => {
    const l = manualPaymentLine({ id: 'm2', amount: 300, currency: 'TTD', receivedOn: '2026-12-10', tutorCurrency: 'USD', rate: 0, payByDays: 14 });
    expect(l).toMatchObject({ currency: 'USD', tutor_amount_ttd: 300, tutor_amount_usd: null, class_price_usd: null });
  });
});
