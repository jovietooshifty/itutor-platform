// Payout planning for Finance (new). Pure — no database, no network.
//
// The system never moves money. Every action here produces a PLAN (batch,
// payouts, allocations, activity) that is written in one transaction by
// fin_commit_payout_plan (migration 315). The admin pays at the bank and
// marks the payout sent.

import { roundTtd } from './money';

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

/** A payment line as the planner needs it. */
export type PlannerLine = {
  id: string;
  tutor_id: string | null;
  due_date: string; // YYYY-MM-DD
  paid_at: string;
  class_name: string | null;
  student_name?: string | null;
  tutor_amount_ttd: number;
  allocated_ttd: number;
  paid_ttd: number;
  payout_status: string;
};

export type TutorInfo = { name: string; bankLast4: string | null };

export type PlanPayout = {
  id: string;
  batch_id: string | null;
  tutor_id: string;
  kind: PayoutKind;
  status: 'prepared' | 'sent';
  amount_ttd: number;
  lines_total_ttd: number;
  advance_applied_ttd: number;
  advance_created_ttd: number;
  line_count: number;
  covers: string;
  method: PayoutMethod | null;
  paid_on: string | null;
  note: string | null;
};

export type PlanAllocation = {
  payout_id: string;
  line_id: string;
  amount_ttd: number;
  expected_remaining_ttd: number;
};

export type PlanActivity = {
  action: string;
  entity_type: string;
  entity_id: string;
  before?: unknown;
  after?: unknown;
  note?: string | null;
};

export type PayoutPlan = {
  batch: {
    id: string;
    csv_filename: string;
    csv_content: string;
    total_ttd: number;
    payout_count: number;
    note: string | null;
  } | null;
  payouts: PlanPayout[];
  allocations: PlanAllocation[];
  activity: PlanActivity[];
};

export type PlanContext = {
  newId: () => string;
  /** Today in Trinidad, YYYY-MM-DD. */
  today: string;
  tutors: Map<string, TutorInfo>;
  /** Advance still to recover, per tutor. */
  advances: Map<string, number>;
  /** Tutors on hold (step 3): nothing can be paid to them. */
  onHold?: Set<string>;
};

export class PayoutError extends Error {}

// ---------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------

/** What of a line is not yet in any payout. */
export function remainingToAllocate(l: Pick<PlannerLine, 'tutor_amount_ttd' | 'allocated_ttd'>): number {
  return roundTtd(Number(l.tutor_amount_ttd) - Number(l.allocated_ttd));
}

/** What of a line the tutor has not yet received (prepared or not). */
export function unpaidAmount(l: Pick<PlannerLine, 'tutor_amount_ttd' | 'paid_ttd' | 'payout_status'>): number {
  if (l.payout_status === 'cancelled') return 0;
  return roundTtd(Number(l.tutor_amount_ttd) - Number(l.paid_ttd));
}

export function isPayable(l: PlannerLine): boolean {
  return !!l.tutor_id && l.payout_status === 'scheduled' && remainingToAllocate(l) > 0;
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

const money = (n: number) => `TT$${roundTtd(n).toFixed(2)}`;

export function describeCovers(args: {
  kind: PayoutKind;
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
      const partial = roundTtd(amount) < remainingToAllocate(line) ? ` (part: ${money(amount)})` : '';
      return `${what}, paid ${shortDate(line.paid_at)}${partial}`;
    });
    parts.push(`${n} payment${n === 1 ? '' : 's'}: ${items.join('; ')}${n > 4 ? `; +${n - 4} more` : ''}`);
  }
  if (args.advanceApplied) parts.push(`less advance ${money(args.advanceApplied)}`);
  if (args.advanceCreated) parts.push(`advance ${money(args.advanceCreated)} (more than owed)`);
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
  amount_ttd: number;
  date: string; // YYYY-MM-DD
  covers: string;
  status: PayoutStatus;
};

export const CSV_HEADER = [
  'payout id',
  'batch',
  'tutor name',
  'bank account (last 4)',
  'amount TTD',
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
        roundTtd(r.amount_ttd).toFixed(2),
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
// Plans
// ---------------------------------------------------------------------

function tutorName(ctx: PlanContext, tutorId: string) {
  return ctx.tutors.get(tutorId)?.name ?? 'Unknown tutor';
}

function assertNotOnHold(ctx: PlanContext, tutorId: string) {
  if (ctx.onHold?.has(tutorId)) {
    throw new PayoutError(`${tutorName(ctx, tutorId)} is on hold. Release the hold before paying them.`);
  }
}

function withBatch(ctx: PlanContext, payouts: PlanPayout[], allocations: PlanAllocation[], activity: PlanActivity[], note: string | null): PayoutPlan {
  const batchId = ctx.newId();
  for (const p of payouts) p.batch_id = batchId;
  const total = roundTtd(payouts.reduce((s, p) => s + p.amount_ttd, 0));
  const csv = buildPayoutCsv(
    payouts.map((p) => ({
      payout_id: p.id,
      batch_id: batchId,
      tutor_name: tutorName(ctx, p.tutor_id),
      bank_last4: ctx.tutors.get(p.tutor_id)?.bankLast4 ?? null,
      amount_ttd: p.amount_ttd,
      date: ctx.today,
      covers: p.covers,
      status: p.status,
    }))
  );
  activity.unshift({
    action: 'batch.create',
    entity_type: 'batch',
    entity_id: batchId,
    after: { payouts: payouts.length, total_ttd: total, tutors: payouts.map((p) => tutorName(ctx, p.tutor_id)) },
  });
  return {
    batch: {
      id: batchId,
      csv_filename: `itutor-payouts-${ctx.today}-${batchId.slice(0, 8)}.csv`,
      csv_content: csv,
      total_ttd: total,
      payout_count: payouts.length,
      note,
    },
    payouts,
    allocations,
    activity,
  };
}

/**
 * Pays the chosen lines in full (whatever of each is still open), one payout
 * per tutor, all in one batch. Any advance the tutor owes is taken off.
 */
export function planLinesPayout(lines: PlannerLine[], ctx: PlanContext, note: string | null = null): PayoutPlan {
  const payable = lines.filter(isPayable);
  if (payable.length === 0) throw new PayoutError('Nothing open to pay in the lines chosen.');

  const byTutor = new Map<string, PlannerLine[]>();
  for (const l of payable) {
    const list = byTutor.get(l.tutor_id!) ?? [];
    list.push(l);
    byTutor.set(l.tutor_id!, list);
  }

  const payouts: PlanPayout[] = [];
  const allocations: PlanAllocation[] = [];
  const activity: PlanActivity[] = [];

  for (const [tutorId, list] of Array.from(byTutor.entries())) {
    assertNotOnHold(ctx, tutorId);
    const sorted = sortOldestFirst(list);
    const allocs = sorted.map((line) => ({ line, amount: remainingToAllocate(line) }));
    const linesTotal = roundTtd(allocs.reduce((s, a) => s + a.amount, 0));
    const advanceApplied = roundTtd(Math.min(ctx.advances.get(tutorId) ?? 0, linesTotal));
    const id = ctx.newId();
    const payout: PlanPayout = {
      id,
      batch_id: null,
      tutor_id: tutorId,
      kind: 'lines',
      status: 'prepared',
      amount_ttd: roundTtd(linesTotal - advanceApplied),
      lines_total_ttd: linesTotal,
      advance_applied_ttd: advanceApplied,
      advance_created_ttd: 0,
      line_count: allocs.length,
      covers: describeCovers({ kind: 'lines', allocations: allocs, advanceApplied }),
      method: 'bank_transfer',
      paid_on: null,
      note,
    };
    payouts.push(payout);
    for (const a of allocs) {
      allocations.push({ payout_id: id, line_id: a.line.id, amount_ttd: a.amount, expected_remaining_ttd: remainingToAllocate(a.line) });
    }
    activity.push({
      action: 'payout.prepare',
      entity_type: 'payout',
      entity_id: id,
      after: {
        tutor_id: tutorId,
        tutor: tutorName(ctx, tutorId),
        amount_ttd: payout.amount_ttd,
        lines: allocs.length,
        lines_total_ttd: linesTotal,
        advance_applied_ttd: advanceApplied,
      },
    });
  }

  return withBatch(ctx, payouts, allocations, activity, note);
}

/**
 * One tutor, an amount:
 *   part      — at most what is owed; oldest lines first, the rest stay open.
 *   one_off   — any amount; beyond what is owed becomes an advance.
 *   recorded  — already paid elsewhere: saved as Sent, clears the oldest
 *               lines; beyond what is owed becomes an advance.
 */
export function planAmountPayout(
  args: {
    kind: 'part' | 'one_off' | 'recorded';
    tutorId: string;
    amount: number;
    openLines: PlannerLine[];
    method?: PayoutMethod | null;
    paidOn?: string | null;
    note?: string | null;
  },
  ctx: PlanContext
): PayoutPlan {
  const amount = roundTtd(args.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new PayoutError('Enter an amount above zero.');
  if (args.kind !== 'recorded') assertNotOnHold(ctx, args.tutorId);

  const mine = args.openLines.filter((l) => l.tutor_id === args.tutorId);
  const owed = roundTtd(mine.filter(isPayable).reduce((s, l) => s + remainingToAllocate(l), 0));

  if (args.kind === 'part' && amount > owed) {
    throw new PayoutError(
      owed > 0
        ? `That is more than the TT$${owed.toFixed(2)} owed. Use a one-off payout to pay more.`
        : 'Nothing is owed to this tutor. Use a one-off payout instead.'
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
    kind: args.kind,
    status: args.kind === 'recorded' ? 'sent' : 'prepared',
    amount_ttd: amount,
    lines_total_ttd: allocated,
    advance_applied_ttd: 0,
    advance_created_ttd: advanceCreated,
    line_count: allocs.length,
    covers: describeCovers({ kind: args.kind, allocations: allocs, advanceCreated, method }),
    method,
    paid_on: args.kind === 'recorded' ? args.paidOn! : null,
    note: args.note?.trim() || null,
  };
  const allocations = allocs.map((a) => ({
    payout_id: id,
    line_id: a.line.id,
    amount_ttd: a.amount,
    expected_remaining_ttd: remainingToAllocate(a.line),
  }));
  const activity: PlanActivity[] = [
    {
      action: args.kind === 'part' ? 'payout.part' : args.kind === 'one_off' ? 'payout.one_off' : 'payout.recorded',
      entity_type: 'payout',
      entity_id: id,
      after: {
        tutor_id: args.tutorId,
        tutor: tutorName(ctx, args.tutorId),
        amount_ttd: amount,
        lines: allocs.length,
        lines_total_ttd: allocated,
        advance_created_ttd: advanceCreated,
        ...(args.kind === 'recorded' ? { method, paid_on: args.paidOn } : {}),
      },
      note: payout.note,
    },
  ];

  if (args.kind === 'recorded') {
    return { batch: null, payouts: [payout], allocations, activity };
  }
  return withBatch(ctx, [payout], allocations, activity, payout.note);
}

// ---------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------

export type OverviewLine = PlannerLine & { tutor_name?: string };

export function summarizeOwed(lines: OverviewLine[], today: string) {
  const in7 = addDays(today, 7);
  let owedNow = 0;
  let overdue = 0;
  let dueIn7 = 0;
  const needs = new Map<string, { tutorId: string; tutorName: string; amount: number; overdue: number; lineIds: string[]; oldestDue: string }>();

  for (const l of lines) {
    const unpaid = unpaidAmount(l);
    if (unpaid <= 0 || l.payout_status === 'paid') continue;
    owedNow = roundTtd(owedNow + unpaid);
    if (l.due_date < today) overdue = roundTtd(overdue + unpaid);
    else if (l.due_date <= in7) dueIn7 = roundTtd(dueIn7 + unpaid);

    if (isPayable(l) && l.due_date <= in7) {
      const rem = remainingToAllocate(l);
      const row = needs.get(l.tutor_id!) ?? {
        tutorId: l.tutor_id!,
        tutorName: l.tutor_name ?? 'Unknown tutor',
        amount: 0,
        overdue: 0,
        lineIds: [],
        oldestDue: l.due_date,
      };
      row.amount = roundTtd(row.amount + rem);
      if (l.due_date < today) row.overdue = roundTtd(row.overdue + rem);
      row.lineIds.push(l.id);
      if (l.due_date < row.oldestDue) row.oldestDue = l.due_date;
      needs.set(l.tutor_id!, row);
    }
  }

  return {
    owedNow,
    overdue,
    dueIn7,
    needsAction: Array.from(needs.values()).sort(
      (a, b) => a.oldestDue.localeCompare(b.oldestDue) || b.amount - a.amount
    ),
  };
}
