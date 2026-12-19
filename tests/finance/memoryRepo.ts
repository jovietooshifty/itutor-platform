// In-memory stand-in for the Finance (new) database, for tests only.
// Mirrors the rules of the migration 315/316 functions: lines are re-checked
// at commit, paid lines and sent payouts never change, cancel returns lines.

import type { Actor, PayoutRepo } from '@/lib/finance/payoutService';
import { type PayoutPlan, type PlannerLine, PayoutError } from '@/lib/finance/payouts';
import { roundTtd } from '@/lib/finance/money';

export type MemLine = PlannerLine & { student_paid_ttd?: number; stripe_invoice_id?: string };
export type MemPayout = Omit<PayoutPlan['payouts'][number], 'status'> & { status: 'prepared' | 'sent' | 'cancelled' };
export type MemActivity = { action: string; actor_email: string | null; entity_id?: string; after?: any; note?: any };

function lineStatus(amount: number, allocated: number, paid: number) {
  if (paid >= amount && amount > 0) return 'paid';
  if (allocated >= amount && amount > 0) return 'in_batch';
  return 'scheduled';
}

export class MemoryDb {
  lines = new Map<string, MemLine>();
  payouts = new Map<string, MemPayout>();
  batches = new Map<string, { id: string; status: string; csv_content: string; total_ttd: number }>();
  allocations: { payout_id: string; line_id: string; amount_ttd: number }[] = [];
  advances: { tutor_id: string; amount_ttd: number; source: string; source_id: string | null }[] = [];
  activity: MemActivity[] = [];
  onHold = new Set<string>();
  tutors = new Map<string, { name: string; bankLast4: string | null }>();

  addLine(l: Partial<MemLine> & { id: string; tutor_id: string; due_date: string; tutor_amount_ttd: number }) {
    this.lines.set(l.id, {
      paid_at: `${l.due_date}T12:00:00Z`,
      class_name: 'Maths',
      student_name: 'Sam',
      allocated_ttd: 0,
      paid_ttd: 0,
      payout_status: 'scheduled',
      ...l,
    } as MemLine);
  }

  advanceBalance(tutorId: string) {
    const credit = this.advances.filter((a) => a.tutor_id === tutorId).reduce((s, a) => s + a.amount_ttd, 0);
    const used = Array.from(this.payouts.values())
      .filter((p) => p.tutor_id === tutorId && p.status !== 'cancelled')
      .reduce((s, p) => s + p.advance_applied_ttd, 0);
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

  private log(actor: Actor, action: string, entity_id?: string, after?: any, note?: any) {
    this.activity.push({ action, actor_email: actor.email, entity_id, after, note });
  }

  commit(plan: PayoutPlan, actor: Actor) {
    // Validate everything first: all or nothing, like the SQL transaction.
    for (const p of plan.payouts) {
      if (p.advance_applied_ttd > this.advanceBalance(p.tutor_id) + 1e-9) {
        throw new PayoutError('The advance to recover for this tutor changed. Reload and try again.');
      }
    }
    for (const a of plan.allocations) {
      const l = this.lines.get(a.line_id);
      const payout = plan.payouts.find((p) => p.id === a.payout_id);
      if (!l || !payout || payout.tutor_id !== l.tutor_id) throw new PayoutError('Line or payout mismatch');
      const rem = roundTtd(l.tutor_amount_ttd - l.allocated_ttd);
      if (l.payout_status !== 'scheduled' || rem !== a.expected_remaining_ttd || a.amount_ttd <= 0 || a.amount_ttd > rem) {
        throw new PayoutError('A payment line changed since you looked at it. Reload and try again.');
      }
    }
    if (plan.batch) {
      this.batches.set(plan.batch.id, { id: plan.batch.id, status: 'prepared', csv_content: plan.batch.csv_content, total_ttd: plan.batch.total_ttd });
    }
    for (const p of plan.payouts) {
      this.payouts.set(p.id, { ...p });
      if (p.status === 'sent' && p.advance_created_ttd > 0) {
        this.advances.push({ tutor_id: p.tutor_id, amount_ttd: p.advance_created_ttd, source: 'payout_overpaid', source_id: p.id });
      }
    }
    for (const a of plan.allocations) {
      const l = this.lines.get(a.line_id)!;
      const sent = this.payouts.get(a.payout_id)!.status === 'sent';
      this.allocations.push({ payout_id: a.payout_id, line_id: a.line_id, amount_ttd: a.amount_ttd });
      l.allocated_ttd = roundTtd(l.allocated_ttd + a.amount_ttd);
      if (sent) l.paid_ttd = roundTtd(l.paid_ttd + a.amount_ttd);
      l.payout_status = lineStatus(l.tutor_amount_ttd, l.allocated_ttd, l.paid_ttd);
    }
    if (plan.batch) this.refreshBatch(plan.batch.id);
    for (const e of plan.activity) this.log(actor, e.action, e.entity_id, e.after, e.note);
  }

  markSent(ids: string[], paidOn: string, actor: Actor) {
    let n = 0;
    for (const id of ids) {
      const p = this.payouts.get(id);
      if (!p || p.status !== 'prepared') continue;
      p.status = 'sent';
      p.paid_on = paidOn;
      for (const a of this.allocations.filter((x) => x.payout_id === id)) {
        const l = this.lines.get(a.line_id)!;
        l.paid_ttd = roundTtd(l.paid_ttd + a.amount_ttd);
        l.payout_status = lineStatus(l.tutor_amount_ttd, l.allocated_ttd, l.paid_ttd);
      }
      if (p.advance_created_ttd > 0 && !this.advances.some((x) => x.source_id === id)) {
        this.advances.push({ tutor_id: p.tutor_id, amount_ttd: p.advance_created_ttd, source: 'payout_overpaid', source_id: id });
      }
      this.log(actor, 'payout.mark_sent', id, { amount_ttd: p.amount_ttd });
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
      l.allocated_ttd = roundTtd(l.allocated_ttd - a.amount_ttd);
      l.payout_status = lineStatus(l.tutor_amount_ttd, l.allocated_ttd, l.paid_ttd);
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
          .filter((l) => tutorIds.includes(l.tutor_id!) && l.payout_status === 'scheduled' && l.tutor_amount_ttd - l.allocated_ttd > 0)
          .map(clone);
      },
      async tutorInfo(tutorIds) {
        return new Map(tutorIds.filter((t) => db.tutors.has(t)).map((t) => [t, db.tutors.get(t)!]));
      },
      async advanceBalances(tutorIds) {
        return new Map(tutorIds.map((t) => [t, db.advanceBalance(t)]));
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
// Step 3: refunds, rules, holds (mirrors migration 316)
// ---------------------------------------------------------------------
import type { RefundDeps, RefundRecord, StripeRefunds } from '@/lib/finance/refundService';
import type { HoldRepo } from '@/lib/finance/refundService';
import { DEFAULT_RULES, type PayoutRules, RefundError, type RefundLine } from '@/lib/finance/refunds';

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
      student_paid_ttd: l.student_paid_ttd ?? l.tutor_amount_ttd,
      class_price_ttd: l.tutor_amount_ttd,
      tutor_amount_ttd: l.tutor_amount_ttd,
      allocated_ttd: l.allocated_ttd,
      paid_ttd: l.paid_ttd,
      payout_status: l.payout_status,
      refund_reduction_ttd: (l as any).refund_reduction_ttd ?? 0,
    };
  }

  record(rec: RefundRecord, actor: Actor) {
    if (rec.line) {
      const l = this.db.lines.get(rec.line.id);
      if (!l) throw new RefundError('Payment line no longer exists');
      if (l.tutor_amount_ttd !== rec.line.expected_tutor_amount_ttd || l.allocated_ttd !== rec.line.expected_allocated_ttd || l.paid_ttd !== rec.line.expected_paid_ttd) {
        throw new RefundError('The tutor’s line changed while refunding. Reload and check it.');
      }
      if (l.allocated_ttd > l.paid_ttd) throw new RefundError('This line is in a prepared payout. Cancel that payout first.');
      const newT = rec.line.new_tutor_amount_ttd;
      if (newT > l.tutor_amount_ttd || newT < l.paid_ttd) throw new RefundError('Refund would change money already paid');
      if (l.payout_status === 'paid' && newT !== l.tutor_amount_ttd) throw new RefundError('a paid line can never be changed');
      const reduction = roundTtd(l.tutor_amount_ttd - newT);
      l.tutor_amount_ttd = newT;
      (l as any).refund_reduction_ttd = roundTtd(((l as any).refund_reduction_ttd ?? 0) + reduction);
      if (l.payout_status !== 'paid') {
        l.payout_status = newT === 0 && l.paid_ttd === 0 ? 'cancelled' : lineStatus(newT, l.allocated_ttd, l.paid_ttd);
      }
    }
    if (rec.refund.status !== 'failed' && rec.refund.advance_ttd > 0) {
      this.db.advances.push({ tutor_id: rec.refund.tutor_id!, amount_ttd: rec.refund.advance_ttd, source: 'refund_after_payout', source_id: rec.refund.id });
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
            tutorShares: roundTtd(done.reduce((s, r) => s + r.tutor_share_ttd, 0)),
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
            allocations: self.db.allocations.filter((a) => a.payout_id === payoutId).map((a) => ({ line_id: a.line_id, amount_ttd: a.amount_ttd })),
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
