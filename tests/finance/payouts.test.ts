import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryDb, idGen } from './memoryRepo';
import {
  cancelPayout,
  markBatchSent,
  markPayoutsSent,
  payAmount,
  payDueForTutors,
  payLines,
} from '@/lib/finance/payoutService';
import { CSV_HEADER, PayoutError, buildPayoutCsv, bankLast4, summarizeOwed } from '@/lib/finance/payouts';

const ALICE = 'tutor-alice';
const BOB = 'tutor-bob';
const ME = { id: 'admin-1', email: 'admin@myitutor.com' };
const TODAY = '2026-12-17';

let db: MemoryDb;
let env: { today: string; newId: () => string };

beforeEach(() => {
  db = new MemoryDb();
  env = { today: TODAY, newId: idGen() };
  db.tutors.set(ALICE, { name: 'Alice Tutor', bank: { TTD: '4321', USD: null } });
  db.tutors.set(BOB, { name: 'Bob, "The" Tutor', bank: { TTD: '9999', USD: null } });
  db.addLine({ id: 'a1', tutor_id: ALICE, due_date: '2026-12-10', owed_amount: 100 });
  db.addLine({ id: 'a2', tutor_id: ALICE, due_date: '2026-12-20', owed_amount: 100 });
  db.addLine({ id: 'a3', tutor_id: ALICE, due_date: '2027-01-15', owed_amount: 100 });
  db.addLine({ id: 'b1', tutor_id: BOB, due_date: '2026-12-18', owed_amount: 250 });
});

describe('paying one line', () => {
  it('prepares one payout in its own batch, then marks it sent', async () => {
    const plan = await payLines(db.repo(), ME, ['a2'], env);
    expect(plan.payouts).toHaveLength(1);
    expect(plan.payouts[0]).toMatchObject({ tutor_id: ALICE, currency: 'TTD', amount: 100, status: 'prepared', line_count: 1 });
    expect(db.lines.get('a2')!.payout_status).toBe('in_batch');
    expect(db.lines.get('a1')!.payout_status).toBe('scheduled');
    expect(db.batches.get(plan.batches[0].id)!.status).toBe('prepared');

    await expect(payLines(db.repo(), ME, ['a2'], env)).rejects.toThrow(PayoutError);

    expect(await markPayoutsSent(db.repo(), ME, [plan.payouts[0].id], TODAY, env)).toBe(1);
    expect(db.lines.get('a2')!.payout_status).toBe('paid');
    expect(db.batches.get(plan.batches[0].id)!.status).toBe('sent');
    expect(db.activity.map((a) => a.action)).toEqual(['batch.create', 'payout.prepare', 'payout.mark_sent']);
    expect(db.activity.every((a) => a.actor_email === 'admin@myitutor.com')).toBe(true);
  });

  it('refuses a stale plan (line changed after it was read)', async () => {
    const repo = db.repo();
    const realCommit = repo.commitPlan;
    repo.commitPlan = async (plan, actor) => {
      db.lines.get('a1')!.allocated_amount = 50;
      return realCommit(plan, actor);
    };
    await expect(payLines(repo, ME, ['a1'], env)).rejects.toThrow(/changed/);
    expect(db.payouts.size).toBe(0);
  });
});

describe('paying a batch', () => {
  it('makes one payout per tutor in one batch; Mark all sent pays every line', async () => {
    const plan = await payLines(db.repo(), ME, ['a1', 'a2', 'b1'], env);
    expect(plan.batches).toHaveLength(1);
    expect(plan.payouts).toHaveLength(2);
    const alice = plan.payouts.find((p) => p.tutor_id === ALICE)!;
    expect(alice).toMatchObject({ amount: 200, line_count: 2 });
    expect(plan.batches[0]).toMatchObject({ total: 450, currency: 'TTD' });

    await markPayoutsSent(db.repo(), ME, [alice.id], TODAY, env);
    expect(db.batches.get(plan.batches[0].id)!.status).toBe('partly_sent');

    expect(await markBatchSent(db.repo(), ME, plan.batches[0].id, TODAY, env)).toBe(1);
    expect(db.batches.get(plan.batches[0].id)!.status).toBe('sent');
    for (const id of ['a1', 'a2', 'b1']) expect(db.lines.get(id)!.payout_status).toBe('paid');
    expect(db.lines.get('a3')!.payout_status).toBe('scheduled');
  });

  it('"Pay everything due" takes overdue and next-7-days lines only', async () => {
    const plan = await payDueForTutors(db.repo(), ME, [ALICE, BOB], env);
    expect(plan.allocations.map((a) => a.line_id).sort()).toEqual(['a1', 'a2', 'b1']);
  });
});

describe('part payment', () => {
  it('pays the oldest lines first; the rest keep their own due dates', async () => {
    const plan = await payAmount(db.repo(), ME, { kind: 'part', tutorId: ALICE, currency: 'TTD', amount: 150 }, env);
    expect(plan.allocations.map((a) => [a.line_id, a.amount])).toEqual([
      ['a1', 100],
      ['a2', 50],
    ]);
    expect(db.lines.get('a1')!.payout_status).toBe('in_batch');
    expect(db.lines.get('a2')).toMatchObject({ payout_status: 'scheduled', allocated_amount: 50, due_date: '2026-12-20' });
    expect(db.lines.get('a3')).toMatchObject({ allocated_amount: 0, due_date: '2027-01-15' });
    const rest = await payLines(db.repo(), ME, ['a2'], env);
    expect(rest.payouts[0].amount).toBe(50);
  });

  it('refuses more than is owed', async () => {
    await expect(payAmount(db.repo(), ME, { kind: 'part', tutorId: BOB, currency: 'TTD', amount: 251 }, env)).rejects.toThrow(/more than/);
  });
});

describe('advance', () => {
  it('a one-off above what is owed saves the extra as an advance, taken off the next payout', async () => {
    const oneOff = await payAmount(db.repo(), ME, { kind: 'one_off', tutorId: BOB, currency: 'TTD', amount: 400 }, env);
    expect(oneOff.payouts[0]).toMatchObject({ amount: 400, lines_total: 250, advance_created: 150 });
    expect(db.advanceBalance(BOB)).toBe(0);
    await markPayoutsSent(db.repo(), ME, [oneOff.payouts[0].id], TODAY, env);
    expect(db.advanceBalance(BOB)).toBe(150);

    db.addLine({ id: 'b2', tutor_id: BOB, due_date: '2026-12-30', owed_amount: 100 });
    db.addLine({ id: 'b3', tutor_id: BOB, due_date: '2027-01-05', owed_amount: 100 });

    const next = await payLines(db.repo(), ME, ['b2'], env);
    expect(next.payouts[0]).toMatchObject({ lines_total: 100, advance_applied: 100, amount: 0 });
    expect(db.advanceBalance(BOB)).toBe(50);

    const after = await payLines(db.repo(), ME, ['b3'], env);
    expect(after.payouts[0]).toMatchObject({ advance_applied: 50, amount: 50 });
    expect(db.advanceBalance(BOB)).toBe(0);
  });

  it('cancelling a payout gives the advance back', async () => {
    db.advances.push({ tutor_id: ALICE, currency: 'TTD', amount: 30, source: 'manual', source_id: null });
    const p = await payLines(db.repo(), ME, ['a1'], env);
    expect(p.payouts[0].amount).toBe(70);
    await cancelPayout(db.repo(), ME, p.payouts[0].id, 'wrong');
    expect(db.advanceBalance(ALICE)).toBe(30);
  });
});

describe('cancel', () => {
  it('returns the lines to open; a sent payout cannot be cancelled', async () => {
    const plan = await payAmount(db.repo(), ME, { kind: 'part', tutorId: ALICE, currency: 'TTD', amount: 150 }, env);
    await cancelPayout(db.repo(), ME, plan.payouts[0].id, 'typo');
    expect(db.lines.get('a1')).toMatchObject({ payout_status: 'scheduled', allocated_amount: 0 });
    expect(db.lines.get('a2')).toMatchObject({ payout_status: 'scheduled', allocated_amount: 0 });
    expect(db.batches.get(plan.batches[0].id)!.status).toBe('cancelled');

    const paid = await payLines(db.repo(), ME, ['a1'], env);
    await markPayoutsSent(db.repo(), ME, [paid.payouts[0].id], TODAY, env);
    await expect(cancelPayout(db.repo(), ME, paid.payouts[0].id, null)).rejects.toThrow(/Only a prepared payout/);
    expect(db.lines.get('a1')!.payout_status).toBe('paid');
    expect(await markPayoutsSent(db.repo(), ME, [paid.payouts[0].id], TODAY, env)).toBe(0);
  });
});

describe('recorded payout made elsewhere', () => {
  it('is saved as Sent with its method and date, clears the oldest lines, no batch', async () => {
    const plan = await payAmount(
      db.repo(),
      ME,
      { kind: 'recorded', tutorId: ALICE, currency: 'TTD', amount: 120, method: 'mercury_wire', paidOn: '2026-12-15' },
      env
    );
    expect(plan.batches).toHaveLength(0);
    expect(plan.payouts[0]).toMatchObject({ status: 'sent', method: 'mercury_wire', paid_on: '2026-12-15', amount: 120 });
    expect(db.lines.get('a1')).toMatchObject({ payout_status: 'paid', paid_amount: 100 });
    expect(db.lines.get('a2')).toMatchObject({ payout_status: 'scheduled', paid_amount: 20, allocated_amount: 20 });
    expect(db.activity.at(-1)).toMatchObject({ action: 'payout.recorded', actor_email: 'admin@myitutor.com' });
  });

  it('beyond what is owed becomes an advance straight away', async () => {
    await payAmount(db.repo(), ME, { kind: 'recorded', tutorId: BOB, currency: 'TTD', amount: 300, method: 'cash', paidOn: TODAY }, env);
    expect(db.advanceBalance(BOB)).toBe(50);
  });

  it('needs a method and a date not in the future', async () => {
    await expect(payAmount(db.repo(), ME, { kind: 'recorded', tutorId: ALICE, currency: 'TTD', amount: 10, paidOn: TODAY }, env)).rejects.toThrow(/how it was paid/);
    await expect(
      payAmount(db.repo(), ME, { kind: 'recorded', tutorId: ALICE, currency: 'TTD', amount: 10, method: 'cash', paidOn: '2027-01-01' }, env)
    ).rejects.toThrow(/future/);
  });
});

describe('CSV', () => {
  it('has the agreed columns, one amount column per currency, last 4 of the bank account only', async () => {
    const plan = await payLines(db.repo(), ME, ['a1', 'b1'], env);
    const rows = plan.batches[0].csv_content.trim().split('\r\n');
    expect(rows[0]).toBe(CSV_HEADER.join(','));
    expect(rows[0]).toBe('payout id,batch,tutor name,bank account (last 4),amount TTD,amount USD,date,what it covers,status');
    const alice = rows.find((r) => r.includes('Alice Tutor'))!;
    expect(alice).toContain(`,${plan.batches[0].id},`);
    expect(alice).toContain(',****4321,100.00,,2026-12-17,');
    expect(alice.endsWith(',Prepared')).toBe(true);
    const bob = rows.find((r) => r.includes('Bob'))!;
    expect(bob).toContain('"Bob, ""The"" Tutor",****9999,250.00,,');
    await markBatchSent(db.repo(), ME, plan.batches[0].id, TODAY, env);
    expect(db.batches.get(plan.batches[0].id)!.csv_content).toBe(plan.batches[0].csv_content);
  });

  it('neutralises spreadsheet formulas and keeps only the last 4 digits', () => {
    const csv = buildPayoutCsv([
      { payout_id: 'p', batch_id: null, tutor_name: '=HYPERLINK("x")', bank_last4: bankLast4('12-3456-7890'), amount: 5, currency: 'USD', date: TODAY, covers: 'x', status: 'sent' },
    ]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('****7890,,5.00,');
    expect(csv).not.toContain('3456');
  });
});

describe('overview', () => {
  it('owed now, overdue, due in 7 days and who needs paying, per currency', () => {
    db.addLine({ id: 'u1', tutor_id: BOB, due_date: '2026-12-01', owed_amount: 40, currency: 'USD' });
    db.addLine({ id: 'u2', tutor_id: BOB, due_date: '2026-12-01', owed_amount: null, currency: 'USD' });
    const s = summarizeOwed(
      Array.from(db.lines.values()).map((l) => ({ ...l, tutor_name: db.tutors.get(l.tutor_id!)!.name })),
      TODAY
    );
    expect(s.owedNow).toEqual({ TTD: 550, USD: 40 });
    expect(s.overdue).toEqual({ TTD: 100, USD: 40 });
    expect(s.dueIn7).toEqual({ TTD: 350, USD: 0 });
    expect(s.amountMissing).toBe(1);
    expect(s.needsAction.map((n) => [n.tutorName, n.currency, n.amount])).toEqual([
      ['Bob, "The" Tutor', 'USD', 40],
      ['Alice Tutor', 'TTD', 200],
      ['Bob, "The" Tutor', 'TTD', 250],
    ]);
  });
});
