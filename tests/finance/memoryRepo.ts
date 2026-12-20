// In-memory stand-in for the Finance (new) database, for tests only.
// Mirrors the rules of the migration 317 functions: lines are re-checked at
// commit, one currency per payout and batch, paid lines and sent payouts
// never change, cancel returns lines, advances are per currency.

import type { Actor, PayoutRepo } from '@/lib/finance/payoutService';
import { type PayoutPlan, type PlannerLine, PayoutError, advanceKey } from '@/lib/finance/payouts';
import { type Currency, roundTtd } from '@/lib/finance/money';
import type { HoldRepo, RefundDeps, RefundRecord, StripeRefunds } from '@/lib/finance/refundService';
import { DEFAULT_RULES, type PayoutRules, RefundError, type RefundLine } from '@/lib/finance/refunds';

export type MemLine = PlannerLine & {
  student_paid_ttd?: number;
  stripe_invoice_id?: string;
  refund_reduction?: number;
};
export type MemPayout = Omit<PayoutPlan['payouts'][number], 'status'> & { status: 'prepared' | 'sent' | 'cancelled' };
export type MemActivity = { action: string; actor_email: string | null; entity_id?: string; after?: any; note?: any };

function lineStatus(owed: number | null, allocated: number, paid: number) {
  if (owed != null && owed > 0 && paid >= owed) return 'paid';
  if (owed != null && owed > 0 && allocated >= owed) return 'in_batch';
  return 'scheduled';
}

export class MemoryDb {
  lines = new Map<string, MemLine>();
  payouts = new Map<string, MemPayout>();
  batches = new Map<string, { id: string; currency: Currency; status: string; csv_content: string; total: number }>();
  allocations: { payout_id: string; line_id: string; amount: number }[] = [];
  advances: { tutor_id: string; currency: Currency; amount: number; source: string; source_id: string | null }[] = [];
  activity: MemActivity[] = [];
  onHold = new Set<string>();
  tutors = new Map<string, { name: string; bank: Record<Currency, string | null> }>();

  addLine(
    l: Partial<MemLine> & { id: string; tutor_id: string; due_date: string; owed_amount: number | null }
  ) {
    this.lines.set(l.id, {
      paid_at: `${l.due_date}T12:00:00Z`,
      class_name: 'Maths',
      student_name: 'Sam',
      currency: 'TTD',
      allocated_amount: 0,
      paid_amount: 0,
      payout_status: 'scheduled',
      refund_reduction: 0,
      ...l,
    } as MemLine);
  }

  advanceBalance(tutorId: string, currency: Currency = 'TTD') {
    const credit = this.advances.filter((a) => a.tutor_id === tutorId && a.currency === currency).reduce((s, a) => s + a.amount, 0);
    const used = Array.from(this.payouts.values())
      .filter((p) => p.tutor_id === tutorId && p.currency === currency && p.status !== 'cancelled')
      .reduce((s, p) => s + p.advance_applied, 0);
    return roundTtd(credit - used);
  }

  private refreshBatch(batchId: string | null) {
    if (!batchId) return;
    const b = this.batches.get(batchId);
    if (!b) return;
    const ps = Array.from(this.payouts.values()).filter((p) => p.batch_id === batchId);
    const prepared = ps.filter((p) => p.status === 'prepared').length;
    const sent = ps.filter((p) => p.status === 'sent').length;
    b.status = prepared === 0 && sent === 0 ? 'cancelled' : prepared === 0 ? 'sent' : sent > 0 ? 'partly_sent' : 'prepared';
  }

  log(actor: Actor, action: string, entity_id?: string, after?: any, note?: any) {
    this.activity.push({ action, actor_email: actor.email, entity_id, after, note });
  }

  commit(plan: PayoutPlan, actor: Actor) {
    // Validate everything first: all or nothing, like the SQL transaction.
    for (const b of plan.batches) {
      if (b.currency !== 'TTD' && b.currency !== 'USD') throw new PayoutError('A batch must be TTD or USD');
    }
    for (const p of plan.payouts) {
      if (p.status === 'prepared' && this.onHold.has(p.tutor_id)) throw new PayoutError('This tutor is on hold.');
      const batch = plan.batches.find((b) => b.id === p.batch_id);
      if (p.batch_id && (!batch || batch.currency !== p.currency)) throw new PayoutError('A batch holds one currency only');
      if (p.advance_applied > this.advanceBalance(p.tutor_id, p.currency) + 1e-9) {
        throw new PayoutError('The advance to recover for this tutor changed. Reload and try again.');
      }
    }
    for (const a of plan.allocations) {
      const l = this.lines.get(a.line_id);
      const payout = plan.payouts.find((p) => p.id === a.payout_id);
      if (!l || !payout || payout.tutor_id !== l.tutor_id) throw new PayoutError('Line or payout mismatch');
      if (l.owed_amount == null) throw new PayoutError(`A payment line has no ${l.currency} amount.`);
      if (payout.currency !== l.currency) throw new PayoutError(`A ${l.currency} line cannot be paid in a ${payout.currency} payout`);
      const rem = roundTtd(l.owed_amount - l.allocated_amount);
      if (l.payout_status !== 'scheduled' || rem !== a.expected_remaining || a.amount <= 0 || a.amount > rem) {
        throw new PayoutError('A payment line changed since you looked at it. Reload and try again.');
      }
    }
    for (const b of plan.batches) {
      this.batches.set(b.id, { id: b.id, currency: b.currency, status: 'prepared', csv_content: b.csv_content, total: b.total });
    }
    for (const p of plan.payouts) {
      this.payouts.set(p.id, { ...p });
      if (p.status === 'sent' && p.advance_created > 0) {
        this.advances.push({ tutor_id: p.tutor_id, currency: p.currency, amount: p.advance_created, source: 'payout_overpaid', source_id: p.id });
      }
    }
    for (const a of plan.allocations) {
      const l = this.lines.get(a.line_id)!;
      const sent = this.payouts.get(a.payout_id)!.status === 'sent';
      this.allocations.push({ payout_id: a.payout_id, line_id: a.line_id, amount: a.amount });
      l.allocated_amount = roundTtd(l.allocated_amount + a.amount);
      if (sent) l.paid_amount = roundTtd(l.paid_amount + a.amount);
      l.payout_status = lineStatus(l.owed_amount, l.allocated_amount, l.paid_amount);
    }
    for (const b of plan.batches) this.refreshBatch(b.id);
    for (const e of plan.activity) this.log(actor, e.action, e.entity_id, e.after, e.note);
  }

  markSent(ids: string[], paidOn: string, actor: Actor) {
    let n = 0;
    for (const id of ids) {
      const p = this.payouts.get(id);
      if (!p || p.status !== 'prepared' || this.onHold.has(p.tutor_id)) continue;
      p.status = 'sent';
      p.paid_on = paidOn;
      for (const a of this.allocations.filter((x) => x.payout_id === id)) {
        const l = this.lines.get(a.line_id)!;
        l.paid_amount = roundTtd(l.paid_amount + a.amount);
        l.payout_status = lineStatus(l.owed_amount, l.allocated_amount, l.paid_amount);
      }
      if (p.advance_created > 0 && !this.advances.some((x) => x.source_id === id)) {
        this.advances.push({ tutor_id: p.tutor_id, currency: p.currency, amount: p.advance_created, source: 'payout_overpaid', source_id: id });
      }
      this.log(actor, 'payout.mark_sent', id, { amount: p.amount, currency: p.currency });
      this.refreshBatch(p.batch_id);
      n += 1;
    }
    return n;
  }

  cancel(id: string, reason: string | null, actor: Actor) {
    const p = this.payouts.get(id);
    if (!p) throw new PayoutError('Payout not found');
    if (p.status !== 'prepared') throw new PayoutError(`Only a prepared payout can be cancelled (this one is ${p.status})`);
    for (const a of this.allocations.filter((x) => x.payout_id === id)) {
      const l = this.lines.get(a.line_id)!;
      l.allocated_amount = roundTtd(l.allocated_amount - a.amount);
      l.payout_status = lineStatus(l.owed_amount, l.allocated_amount, l.paid_amount);
    }
    p.status = 'cancelled';
    this.refreshBatch(p.batch_id);
    this.log(actor, 'payout.cancel', id, null, reason);
  }

  repo(): PayoutRepo {
    const db = this;
    const clone = (l: MemLine): PlannerLine => ({ ...l });
    return {
      async linesById(ids) {
        return ids.map((id) => db.lines.get(id)).filter(Boolean).map((l) => clone(l!));
      },
      async payableLinesForTutors(tutorIds) {
        return Array.from(db.lines.values())
          .filter(
            (l) =>
              tutorIds.includes(l.tutor_id!) &&
              l.payout_status === 'scheduled' &&
              (l.owed_amount == null || l.owed_amount - l.allocated_amount > 0)
          )
          .map(clone);
      },
      async tutorInfo(tutorIds) {
        return new Map(tutorIds.filter((t) => db.tutors.has(t)).map((t) => [t, db.tutors.get(t)!]));
      },
      async advanceBalances(tutorIds) {
        const m = new Map<string, number>();
        for (const t of tutorIds) for (const c of ['TTD', 'USD'] as Currency[]) m.set(advanceKey(t, c), db.advanceBalance(t, c));
        return m;
      },
      async tutorsOnHold(tutorIds) {
        return new Set(tutorIds.filter((t) => db.onHold.has(t)));
      },
      async commitPlan(plan, actor) {
        db.commit(plan, actor);
      },
      async markSent(ids, paidOn, actor) {
        return db.markSent(ids, paidOn, actor);
      },
      async cancelPayout(id, reason, actor) {
        db.cancel(id, reason, actor);
      },
      async payoutIdsInBatch(batchId) {
        return Array.from(db.payouts.values()).filter((p) => p.batch_id === batchId).map((p) => p.id);
      },
    };
  }
}

export function idGen(prefix = 'id') {
  let n = 0;
  return () => `${prefix}-${String(++n).padStart(4, '0')}-0000-0000-000000000000`;
}

// ---------------------------------------------------------------------
// Refunds, rules, holds
// ---------------------------------------------------------------------

export class RefundMemory {
  refunds: RefundRecord['refund'][] = [];
  rules: PayoutRules = { ...DEFAULT_RULES };
  stripeCalls: { invoiceId: string; amountCents: number }[] = [];
  stripeFails = false;

  constructor(public db: MemoryDb) {}

  private toRefundLine(l: MemLine): RefundLine {
    return {
      id: l.id,
      tutor_id: l.tutor_id,
      student_id: 'student-1',
      class_name: l.class_name,
      stripe_invoice_id: l.stripe_invoice_id ?? `in_${l.id}`,
      student_paid_ttd: l.student_paid_ttd ?? l.owed_amount ?? 0,
      class_price_ttd: l.owed_amount ?? 0,
      currency: l.currency,
      owed_amount: l.owed_amount,
      allocated_amount: l.allocated_amount,
      paid_amount: l.paid_amount,
      payout_status: l.payout_status,
      refund_reduction: l.refund_reduction ?? 0,
    };
  }

  record(rec: RefundRecord, actor: Actor) {
    if (rec.line) {
      const l = this.db.lines.get(rec.line.id);
      if (!l) throw new RefundError('Payment line no longer exists');
      if (
        l.owed_amount !== rec.line.expected_owed_amount ||
        l.allocated_amount !== rec.line.expected_allocated_amount ||
        l.paid_amount !== rec.line.expected_paid_amount
      ) {
        throw new RefundError('The tutor’s line changed while refunding. Reload and check it.');
      }
      if (l.allocated_amount > l.paid_amount) throw new RefundError('This line is in a prepared payout. Cancel that payout first.');
      const newT = rec.line.new_owed_amount;
      if (newT > (l.owed_amount ?? 0) || newT < l.paid_amount) throw new RefundError('Refund would change money already paid');
      if (l.payout_status === 'paid' && newT !== l.owed_amount) throw new RefundError('a paid line can never be changed');
      const reduction = roundTtd((l.owed_amount ?? 0) - newT);
      l.owed_amount = newT;
      l.refund_reduction = roundTtd((l.refund_reduction ?? 0) + reduction);
      if (l.payout_status !== 'paid') {
        l.payout_status = newT === 0 && l.paid_amount === 0 ? 'cancelled' : lineStatus(newT, l.allocated_amount, l.paid_amount);
      }
    }
    if (rec.refund.status !== 'failed' && rec.refund.advance_amount > 0) {
      this.db.advances.push({
        tutor_id: rec.refund.tutor_id!,
        currency: rec.refund.tutor_currency as Currency,
        amount: rec.refund.advance_amount,
        source: 'refund_after_payout',
        source_id: rec.refund.id,
      });
    }
    this.refunds.push({ ...rec.refund });
    for (const e of rec.activity) this.db.activity.push({ action: e.action, actor_email: actor.email, entity_id: e.entity_id, after: e.after, note: e.note });
  }

  deps(): RefundDeps {
    const self = this;
    const stripe: StripeRefunds = {
      async refundInvoice({ invoiceId, amountCents }) {
        self.stripeCalls.push({ invoiceId, amountCents });
        if (self.stripeFails) return { id: null, status: 'failed', failureMessage: 'Your card was declined' };
        return { id: `re_${self.stripeCalls.length}`, status: 'succeeded' };
      },
    };
    return {
      stripe,
      payouts: this.db.repo(),
      refunds: {
        async lineByInvoice(invoiceId) {
          const l = Array.from(self.db.lines.values()).find((x) => (x.stripe_invoice_id ?? `in_${x.id}`) === invoiceId);
          return l ? self.toRefundLine(l) : null;
        },
        async lineById(id) {
          const l = self.db.lines.get(id);
          return l ? self.toRefundLine(l) : null;
        },
        async refundTotals(invoiceId) {
          const done = self.refunds.filter((r) => r.stripe_invoice_id === invoiceId && r.status !== 'failed');
          return {
            refunded: roundTtd(done.reduce((s, r) => s + r.amount_ttd, 0)),
            tutorShares: roundTtd(done.reduce((s, r) => s + r.tutor_share, 0)),
          };
        },
        async rules() {
          return self.rules;
        },
        async recordRefund(rec, actor) {
          self.record(rec, actor);
        },
        async payoutForCancel(payoutId) {
          const p = self.db.payouts.get(payoutId);
          if (!p) return null;
          return {
            id: p.id,
            status: p.status,
            tutor_id: p.tutor_id,
            allocations: self.db.allocations.filter((a) => a.payout_id === payoutId).map((a) => ({ line_id: a.line_id, amount: a.amount })),
          };
        },
      },
    };
  }

  holds(): HoldRepo {
    const db = this.db;
    return {
      async setHold(tutorId, onHold, reason, actor) {
        if (onHold) db.onHold.add(tutorId);
        else db.onHold.delete(tutorId);
        db.activity.push({ action: onHold ? 'hold.on' : 'hold.release', actor_email: actor.email, entity_id: tutorId, note: reason });
      },
    };
  }
}
