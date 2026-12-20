// Payout planning for Finance (new). Pure — no database, no network.
//
// The system never moves money. Every action here produces a PLAN (batches,
// payouts, allocations, activity) that is written in one transaction by
// fin_commit_payout_plan (migration 317). The admin pays at the bank and
// marks the payout sent.
//
// Currencies (step 4): every line is owed in ONE currency, TTD or USD, and a
// payout or batch holds ONE currency only. Mixed selections are split into
// one batch per currency. TTD and USD are never added together.
//   - A USD line's amount comes from the live USD amount Stripe recorded for
//     the invoice. If it is missing the line cannot be paid ("USD amount
//     missing") until someone fixes it from the Exceptions queue.
//   - A payout is refused when the tutor has no bank details for its currency.

import { type Currency, formatMoney, roundTtd } from './money';

export type PayoutKind = 'lines' | 'one_off' | 'part' | 'recorded';
export type PayoutStatus = 'prepared' | 'sent' | 'cancelled';
export type PayoutMethod = 'bank_transfer' | 'personal_account' | 'mercury_wire' | 'ramps_logistics' | 'cash';

export const RECORDED_METHODS: { value: Exclude<PayoutMethod, 'bank_transfer'>; label: string }[] = [
  { value: 'personal_account', label: 'Personal account' },
  { value: 'mercury_wire', label: 'Mercury wire' },
  { value: 'ramps_logistics', label: 'Paid by Ramps Logistics' },
  { value: 'cash', label: 'Cash' },
];

export const METHOD_LABEL: Record<PayoutMethod, string> = {
  bank_transfer: 'Bank transfer',
  personal_account: 'Personal account',
  mercury_wire: 'Mercury wire',
  ramps_logistics: 'Paid by Ramps Logistics',
  cash: 'Cash',
};

export const PAYOUT_STATUS_LABEL: Record<PayoutStatus, string> = {
  prepared: 'Prepared',
  sent: 'Sent',
  cancelled: 'Cancelled',
};

export const KIND_LABEL: Record<PayoutKind, string> = {
  lines: 'Payout',
  one_off: 'One-off payout',
  part: 'Part payment',
  recorded: 'Paid elsewhere',
};

/** A payment line as the planner needs it. Amounts are in the line's currency. */
export type PlannerLine = {
  id: string;
  tutor_id: string | null;
  due_date: string; // YYYY-MM-DD
  paid_at: string;
  class_name: string | null;
  student_name?: string | null;
  currency: Currency;
  /** What the tutor is owed for this line, in `currency`. null = amount missing (USD not known). */
  owed_amount: number | null;
  allocated_amount: number;
  paid_amount: number;
  payout_status: string;
};

export type TutorInfo = {
  name: string;
  /** Last 4 digits of the account on file for each currency, or null when missing. */
  bank: Record<Currency, string | null>;
  /** What is missing for each currency, e.g. "account number". */
  bankMissing?: Partial<Record<Currency, string>>;
};

export type PlanPayout = {
  id: string;
  batch_id: string | null;
  tutor_id: string;
  currency: Currency;
  kind: PayoutKind;
  status: 'prepared' | 'sent';
  amount: number;
  lines_total: number;
  advance_applied: number;
  advance_created: number;
  line_count: number;
  covers: string;
  method: PayoutMethod | null;
  paid_on: string | null;
  note: string | null;
};

export type PlanAllocation = {
  payout_id: string;
  line_id: string;
  amount: number;
  expected_remaining: number;
};

export type PlanActivity = {
  action: string;
  entity_type: string;
  entity_id: string;
  before?: unknown;
  after?: unknown;
  note?: string | null;
};

export type PlanBatch = {
  id: string;
  currency: Currency;
  csv_filename: string;
  csv_content: string;
  total: number;
  payout_count: number;
  note: string | null;
};

export type PayoutPlan = {
  batches: PlanBatch[];
  payouts: PlanPayout[];
  allocations: PlanAllocation[];
  activity: PlanActivity[];
};

export type PlanContext = {
  newId: () => string;
  /** Today in Trinidad, YYYY-MM-DD. */
  today: string;
  tutors: Map<string, TutorInfo>;
  /** Advance still to recover, keyed advanceKey(tutor, currency). */
  advances: Map<string, number>;
  /** Tutors on hold: nothing can be paid to them. */
  onHold?: Set<string>;
};

export class PayoutError extends Error {}

export const advanceKey = (tutorId: string, currency: Currency) => `${tutorId}|${currency}`;

// ---------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------

/** What of a line is not yet in any payout (in its currency). */
export function remainingToAllocate(l: Pick<PlannerLine, 'owed_amount' | 'allocated_amount'>): number {
  if (l.owed_amount == null) return 0;
  return roundTtd(Number(l.owed_amount) - Number(l.allocated_amount));
}

/** What of a line the tutor has not yet received (prepared or not). */
export function unpaidAmount(l: Pick<PlannerLine, 'owed_amount' | 'paid_amount' | 'payout_status'>): number {
  if (l.payout_status === 'cancelled' || l.owed_amount == null) return 0;
  return roundTtd(Number(l.owed_amount) - Number(l.paid_amount));
}

export function isAmountMissing(l: Pick<PlannerLine, 'owed_amount' | 'payout_status'>): boolean {
  return l.owed_amount == null && l.payout_status !== 'cancelled' && l.payout_status !== 'paid';
}

export function isPayable(l: PlannerLine): boolean {
  return !!l.tutor_id && l.payout_status === 'scheduled' && l.owed_amount != null && remainingToAllocate(l) > 0;
}

export function sortOldestFirst<T extends PlannerLine>(lines: T[]): T[] {
  return [...lines].sort(
    (a, b) =>
      a.due_date.localeCompare(b.due_date) ||
      a.paid_at.localeCompare(b.paid_at) ||
      a.id.localeCompare(b.id)
  );
}

/** Takes `amount` from the oldest open lines first; the last may be partly covered. */
export function allocateOldestFirst(lines: PlannerLine[], amount: number) {
  let left = roundTtd(amount);
  const allocations: { line: PlannerLine; amount: number }[] = [];
  for (const l of sortOldestFirst(lines.filter(isPayable))) {
    if (left <= 0) break;
    const take = roundTtd(Math.min(left, remainingToAllocate(l)));
    if (take <= 0) continue;
    allocations.push({ line: l, amount: take });
    left = roundTtd(left - take);
  }
  const allocated = roundTtd(amount - left);
  return { allocations, allocated, leftover: left };
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Due today or earlier, or in the next 7 days. */
export function isDueWithin7(l: Pick<PlannerLine, 'due_date'>, today: string): boolean {
  return l.due_date <= addDays(today, 7);
}

// ---------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------

function shortDate(d: string) {
  return new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

const money = (n: number, c: Currency) => `${c === 'USD' ? 'US$' : 'TT$'}${roundTtd(n).toFixed(2)}`;

export function describeCovers(args: {
  kind: PayoutKind;
  currency: Currency;
  allocations: { line: PlannerLine; amount: number }[];
  advanceApplied?: number;
  advanceCreated?: number;
  method?: PayoutMethod | null;
}): string {
  const parts: string[] = [];
  const n = args.allocations.length;
  if (n > 0) {
    const items = args.allocations.slice(0, 4).map(({ line, amount }) => {
      const what = [line.class_name, line.student_name].filter(Boolean).join(' – ') || 'Class';
      const partial = roundTtd(amount) < remainingToAllocate(line) ? ` (part: ${money(amount, args.currency)})` : '';
      return `${what}, paid ${shortDate(line.paid_at)}${partial}`;
    });
    parts.push(`${n} payment${n === 1 ? '' : 's'}: ${items.join('; ')}${n > 4 ? `; +${n - 4} more` : ''}`);
  }
  if (args.advanceApplied) parts.push(`less advance ${money(args.advanceApplied, args.currency)}`);
  if (args.advanceCreated) parts.push(`advance ${money(args.advanceCreated, args.currency)} (more than owed)`);
  if (args.kind === 'recorded' && args.method) parts.push(`paid by ${METHOD_LABEL[args.method]}`);
  const prefix = args.kind === 'lines' ? '' : `${KIND_LABEL[args.kind]}. `;
  return (prefix + (parts.join(', ') || 'No open payments')).slice(0, 500);
}

// ---------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------

export type CsvRow = {
  payout_id: string;
  batch_id: string | null;
  tutor_name: string;
  bank_last4: string | null;
  amount: number;
  currency: Currency;
  date: string; // YYYY-MM-DD
  covers: string;
  status: PayoutStatus;
};

/**
 * One amount column per currency: a TTD payout fills "amount TTD" and leaves
 * "amount USD" empty, and the other way round. Never summed together.
 */
export const CSV_HEADER = [
  'payout id',
  'batch',
  'tutor name',
  'bank account (last 4)',
  'amount TTD',
  'amount USD',
  'date',
  'what it covers',
  'status',
];

function csvCell(v: string): string {
  // Neutralise spreadsheet formulas and quote anything with separators.
  let s = v;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function bankLast4(identifier: string | null | undefined): string | null {
  const digits = (identifier ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : null;
}

export function buildPayoutCsv(rows: CsvRow[]): string {
  const lines = [CSV_HEADER.join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.payout_id,
        r.batch_id ?? '',
        r.tutor_name,
        r.bank_last4 ? `****${r.bank_last4}` : 'missing',
        r.currency === 'TTD' ? roundTtd(r.amount).toFixed(2) : '',
        r.currency === 'USD' ? roundTtd(r.amount).toFixed(2) : '',
        r.date,
        r.covers,
        PAYOUT_STATUS_LABEL[r.status],
      ]
        .map((c) => csvCell(String(c)))
        .join(',')
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------

function tutorName(ctx: PlanContext, tutorId: string) {
  return ctx.tutors.get(tutorId)?.name ?? 'Unknown tutor';
}

function assertNotOnHold(ctx: PlanContext, tutorId: string) {
  if (ctx.onHold?.has(tutorId)) {
    throw new PayoutError(`${tutorName(ctx, tutorId)} is on hold. Release the hold before paying them.`);
  }
}

/** Bank-detail check: refuse to prepare a payout with nowhere to send it. */
export function assertBankDetails(ctx: PlanContext, tutorId: string, currency: Currency) {
  const t = ctx.tutors.get(tutorId);
  if (!t) throw new PayoutError('That account is not a tutor.');
  if (!t.bank[currency]) {
    const what = t.bankMissing?.[currency] ?? 'account number';
    throw new PayoutError(
      `${t.name} has no ${currency} bank details on file (${what} missing). Add them before preparing a ${currency} payout.`
    );
  }
}

// ---------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------

function newBatch(ctx: PlanContext, currency: Currency, payouts: PlanPayout[], note: string | null): { batch: PlanBatch; activity: PlanActivity } {
  const batchId = ctx.newId();
  for (const p of payouts) p.batch_id = batchId;
  const total = roundTtd(payouts.reduce((s, p) => s + p.amount, 0));
  const csv = buildPayoutCsv(
    payouts.map((p) => ({
      payout_id: p.id,
      batch_id: batchId,
      tutor_name: tutorName(ctx, p.tutor_id),
      bank_last4: ctx.tutors.get(p.tutor_id)?.bank[currency] ?? null,
      amount: p.amount,
      currency,
      date: ctx.today,
      covers: p.covers,
      status: p.status,
    }))
  );
  return {
    batch: {
      id: batchId,
      currency,
      csv_filename: `itutor-payouts-${currency.toLowerCase()}-${ctx.today}-${batchId.slice(0, 8)}.csv`,
      csv_content: csv,
      total,
      payout_count: payouts.length,
      note,
    },
    activity: {
      action: 'batch.create',
      entity_type: 'batch',
      entity_id: batchId,
      after: { currency, payouts: payouts.length, total, tutors: payouts.map((p) => tutorName(ctx, p.tutor_id)) },
    },
  };
}

/**
 * Pays the chosen lines in full (whatever of each is still open), one payout
 * per tutor and currency, one batch per currency. Any advance the tutor owes
 * in that currency is taken off.
 */
export function planLinesPayout(lines: PlannerLine[], ctx: PlanContext, note: string | null = null): PayoutPlan {
  const missing = lines.filter((l) => isAmountMissing(l));
  if (missing.length > 0) {
    throw new PayoutError(
      `${missing.length} line${missing.length === 1 ? ' has' : 's have'} no ${missing[0].currency} amount ("USD amount missing"). Fix ${missing.length === 1 ? 'it' : 'them'} from Exceptions first.`
    );
  }
  const payable = lines.filter(isPayable);
  if (payable.length === 0) throw new PayoutError('Nothing open to pay in the lines chosen.');

  const groups = new Map<string, { tutorId: string; currency: Currency; lines: PlannerLine[] }>();
  for (const l of payable) {
    const key = `${l.currency}|${l.tutor_id}`;
    const g = groups.get(key) ?? { tutorId: l.tutor_id!, currency: l.currency, lines: [] };
    g.lines.push(l);
    groups.set(key, g);
  }

  const payoutsByCurrency = new Map<Currency, PlanPayout[]>();
  const allocations: PlanAllocation[] = [];
  const payoutActivity: PlanActivity[] = [];

  for (const g of Array.from(groups.values())) {
    assertNotOnHold(ctx, g.tutorId);
    assertBankDetails(ctx, g.tutorId, g.currency);
    const allocs = sortOldestFirst(g.lines).map((line) => ({ line, amount: remainingToAllocate(line) }));
    const linesTotal = roundTtd(allocs.reduce((s, a) => s + a.amount, 0));
    const advanceApplied = roundTtd(Math.min(Math.max(0, ctx.advances.get(advanceKey(g.tutorId, g.currency)) ?? 0), linesTotal));
    const id = ctx.newId();
    const payout: PlanPayout = {
      id,
      batch_id: null,
      tutor_id: g.tutorId,
      currency: g.currency,
      kind: 'lines',
      status: 'prepared',
      amount: roundTtd(linesTotal - advanceApplied),
      lines_total: linesTotal,
      advance_applied: advanceApplied,
      advance_created: 0,
      line_count: allocs.length,
      covers: describeCovers({ kind: 'lines', currency: g.currency, allocations: allocs, advanceApplied }),
      method: 'bank_transfer',
      paid_on: null,
      note,
    };
    const list = payoutsByCurrency.get(g.currency) ?? [];
    list.push(payout);
    payoutsByCurrency.set(g.currency, list);
    for (const a of allocs) {
      allocations.push({ payout_id: id, line_id: a.line.id, amount: a.amount, expected_remaining: remainingToAllocate(a.line) });
    }
    payoutActivity.push({
      action: 'payout.prepare',
      entity_type: 'payout',
      entity_id: id,
      after: {
        tutor_id: g.tutorId,
        tutor: tutorName(ctx, g.tutorId),
        currency: g.currency,
        amount: payout.amount,
        lines: allocs.length,
        lines_total: linesTotal,
        advance_applied: advanceApplied,
      },
    });
  }

  const batches: PlanBatch[] = [];
  const batchActivity: PlanActivity[] = [];
  const payouts: PlanPayout[] = [];
  for (const currency of ['TTD', 'USD'] as Currency[]) {
    const list = payoutsByCurrency.get(currency);
    if (!list?.length) continue;
    const { batch, activity } = newBatch(ctx, currency, list, note);
    batches.push(batch);
    batchActivity.push(activity);
    payouts.push(...list);
  }
  return { batches, payouts, allocations, activity: [...batchActivity, ...payoutActivity] };
}

/**
 * One tutor, an amount in one currency:
 *   part      — at most what is owed in that currency; oldest lines first.
 *   one_off   — any amount; beyond what is owed becomes an advance once sent.
 *   recorded  — already paid elsewhere: saved as Sent, clears the oldest
 *               lines; beyond what is owed becomes an advance.
 */
export function planAmountPayout(
  args: {
    kind: 'part' | 'one_off' | 'recorded';
    tutorId: string;
    currency: Currency;
    amount: number;
    openLines: PlannerLine[];
    method?: PayoutMethod | null;
    paidOn?: string | null;
    note?: string | null;
  },
  ctx: PlanContext
): PayoutPlan {
  const amount = roundTtd(args.amount);
  const currency = args.currency;
  if (!Number.isFinite(amount) || amount <= 0) throw new PayoutError('Enter an amount above zero.');
  if (currency !== 'TTD' && currency !== 'USD') throw new PayoutError('Choose TTD or USD.');
  if (args.kind !== 'recorded') {
    assertNotOnHold(ctx, args.tutorId);
    assertBankDetails(ctx, args.tutorId, currency);
  }

  const mine = args.openLines.filter((l) => l.tutor_id === args.tutorId && l.currency === currency);
  const owed = roundTtd(mine.filter(isPayable).reduce((s, l) => s + remainingToAllocate(l), 0));

  if (args.kind === 'part' && amount > owed) {
    throw new PayoutError(
      owed > 0
        ? `That is more than the ${formatMoney(owed, currency)} owed in ${currency}. Use a one-off payout to pay more.`
        : `Nothing is owed to this tutor in ${currency}. Use a one-off payout instead.`
    );
  }
  if (args.kind === 'recorded') {
    if (!args.method || !RECORDED_METHODS.some((m) => m.value === args.method)) {
      throw new PayoutError('Choose how it was paid.');
    }
    if (!args.paidOn || !/^\d{4}-\d{2}-\d{2}$/.test(args.paidOn)) throw new PayoutError('Enter the date it was paid.');
    if (args.paidOn > ctx.today) throw new PayoutError('The date paid cannot be in the future.');
  }

  const { allocations: allocs, allocated, leftover } = allocateOldestFirst(mine, amount);
  const advanceCreated = args.kind === 'part' ? 0 : leftover;
  const id = ctx.newId();
  const method: PayoutMethod = args.kind === 'recorded' ? args.method! : 'bank_transfer';
  const payout: PlanPayout = {
    id,
    batch_id: null,
    tutor_id: args.tutorId,
    currency,
    kind: args.kind,
    status: args.kind === 'recorded' ? 'sent' : 'prepared',
    amount,
    lines_total: allocated,
    advance_applied: 0,
    advance_created: advanceCreated,
    line_count: allocs.length,
    covers: describeCovers({ kind: args.kind, currency, allocations: allocs, advanceCreated, method }),
    method,
    paid_on: args.kind === 'recorded' ? args.paidOn! : null,
    note: args.note?.trim() || null,
  };
  const allocations = allocs.map((a) => ({
    payout_id: id,
    line_id: a.line.id,
    amount: a.amount,
    expected_remaining: remainingToAllocate(a.line),
  }));
  const activity: PlanActivity[] = [
    {
      action: args.kind === 'part' ? 'payout.part' : args.kind === 'one_off' ? 'payout.one_off' : 'payout.recorded',
      entity_type: 'payout',
      entity_id: id,
      after: {
        tutor_id: args.tutorId,
        tutor: tutorName(ctx, args.tutorId),
        currency,
        amount,
        lines: allocs.length,
        lines_total: allocated,
        advance_created: advanceCreated,
        ...(args.kind === 'recorded' ? { method, paid_on: args.paidOn } : {}),
      },
      note: payout.note,
    },
  ];

  if (args.kind === 'recorded') {
    return { batches: [], payouts: [payout], allocations, activity };
  }
  const { batch, activity: batchActivity } = newBatch(ctx, currency, [payout], payout.note);
  return { batches: [batch], payouts: [payout], allocations, activity: [batchActivity, ...activity] };
}

// ---------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------

export type OverviewLine = PlannerLine & { tutor_name?: string };

type Money2 = Record<Currency, number>;
const zero = (): Money2 => ({ TTD: 0, USD: 0 });

export function summarizeOwed(lines: OverviewLine[], today: string, onHold: Set<string> = new Set()) {
  const in7 = addDays(today, 7);
  const owedNow = zero();
  const overdue = zero();
  const dueIn7 = zero();
  let amountMissing = 0;
  const needs = new Map<
    string,
    { tutorId: string; tutorName: string; currency: Currency; amount: number; overdue: number; lineIds: string[]; oldestDue: string; onHold: boolean }
  >();

  for (const l of lines) {
    if (isAmountMissing(l)) {
      amountMissing += 1;
      continue;
    }
    const unpaid = unpaidAmount(l);
    if (unpaid <= 0 || l.payout_status === 'paid') continue;
    const c = l.currency;
    owedNow[c] = roundTtd(owedNow[c] + unpaid);
    if (l.due_date < today) overdue[c] = roundTtd(overdue[c] + unpaid);
    else if (l.due_date <= in7) dueIn7[c] = roundTtd(dueIn7[c] + unpaid);

    if (isPayable(l) && l.due_date <= in7) {
      const rem = remainingToAllocate(l);
      const key = `${l.tutor_id}|${c}`;
      const row = needs.get(key) ?? {
        tutorId: l.tutor_id!,
        tutorName: l.tutor_name ?? 'Unknown tutor',
        currency: c,
        amount: 0,
        overdue: 0,
        lineIds: [],
        oldestDue: l.due_date,
        onHold: onHold.has(l.tutor_id!),
      };
      row.amount = roundTtd(row.amount + rem);
      if (l.due_date < today) row.overdue = roundTtd(row.overdue + rem);
      row.lineIds.push(l.id);
      if (l.due_date < row.oldestDue) row.oldestDue = l.due_date;
      needs.set(key, row);
    }
  }

  return {
    owedNow,
    overdue,
    dueIn7,
    amountMissing,
    needsAction: Array.from(needs.values()).sort(
      (a, b) => a.oldestDue.localeCompare(b.oldestDue) || a.currency.localeCompare(b.currency) || b.amount - a.amount
    ),
  };
}
