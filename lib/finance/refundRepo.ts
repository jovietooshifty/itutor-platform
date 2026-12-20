// Supabase + Stripe implementations for refunds, holds and rules. Server only.

import type { SupabaseClient } from '@supabase/supabase-js';
import Stripe from 'stripe';
import { getStripeClient } from '@/lib/payments/stripeClient';
import { invoicePaymentRefs } from '@/lib/credits/stripeLookup';
import { assertStripeTestMode } from './stripeSync';
import { logFinanceActivity } from './activity';
import type { HoldRepo, RefundRepo, StripeRefunds } from './refundService';
import { RefundError, type RefundLine } from './refunds';
import { loadRules } from './rulesStore';

export { loadRules };
import { roundTtd } from './money';

type Admin = SupabaseClient<any, 'public', any>;

const LINE_COLS =
  'id, tutor_id, student_id, class_name, stripe_invoice_id, student_paid_ttd, class_price_ttd, currency, owed_amount, allocated_amount, paid_amount, payout_status, refund_reduction';

function toLine(r: any): RefundLine {
  return {
    id: r.id,
    tutor_id: r.tutor_id,
    student_id: r.student_id,
    class_name: r.class_name,
    stripe_invoice_id: r.stripe_invoice_id,
    student_paid_ttd: Number(r.student_paid_ttd ?? 0),
    class_price_ttd: Number(r.class_price_ttd ?? 0),
    currency: r.currency === 'USD' ? 'USD' : 'TTD',
    owed_amount: r.owed_amount == null ? null : Number(r.owed_amount),
    allocated_amount: Number(r.allocated_amount ?? 0),
    paid_amount: Number(r.paid_amount ?? 0),
    payout_status: r.payout_status,
    refund_reduction: Number(r.refund_reduction ?? 0),
  };
}

export function createSupabaseRefundRepo(admin: Admin): RefundRepo {
  return {
    async lineByInvoice(invoiceId) {
      const { data, error } = await admin.from('fin_payment_lines').select(LINE_COLS).eq('stripe_invoice_id', invoiceId).maybeSingle();
      if (error) throw new Error(error.message);
      return data ? toLine(data) : null;
    },
    async lineById(lineId) {
      const { data, error } = await admin.from('fin_payment_lines').select(LINE_COLS).eq('id', lineId).maybeSingle();
      if (error) throw new Error(error.message);
      return data ? toLine(data) : null;
    },
    async refundTotals(invoiceId) {
      const { data, error } = await admin
        .from('fin_refunds')
        .select('amount_ttd, tutor_share, status')
        .eq('stripe_invoice_id', invoiceId)
        .in('status', ['succeeded', 'pending']);
      if (error) throw new Error(error.message);
      let refunded = 0;
      let tutorShares = 0;
      for (const r of (data ?? []) as any[]) {
        refunded = roundTtd(refunded + Number(r.amount_ttd));
        tutorShares = roundTtd(tutorShares + Number(r.tutor_share));
      }
      return { refunded, tutorShares };
    },
    rules: () => loadRules(admin),
    async recordRefund(record, actor) {
      const { error } = await admin.rpc('fin_record_refund', {
        p: record,
        p_actor_id: actor.id,
        p_actor_email: actor.email,
      });
      if (error) throw new RefundError(error.message);
    },
    async payoutForCancel(payoutId) {
      const { data: p, error } = await admin.from('fin_payouts').select('id, status, tutor_id').eq('id', payoutId).maybeSingle();
      if (error) throw new Error(error.message);
      if (!p) return null;
      const { data: allocs, error: aErr } = await admin
        .from('fin_payout_allocations')
        .select('line_id, amount')
        .eq('payout_id', payoutId);
      if (aErr) throw new Error(aErr.message);
      return {
        id: (p as any).id,
        status: (p as any).status,
        tutor_id: (p as any).tutor_id,
        allocations: ((allocs ?? []) as any[]).map((a) => ({ line_id: a.line_id, amount: Number(a.amount) })),
      };
    },
  };
}

/** Refunds in Stripe TEST mode only. */
export function createStripeRefunds(): StripeRefunds {
  return {
    async refundInvoice({ invoiceId, amountCents, idempotencyKey, metadata }) {
      assertStripeTestMode();
      const stripe = getStripeClient();
      const refs = await invoicePaymentRefs(stripe, invoiceId);
      if (!refs.paymentIntentId && !refs.chargeId) {
        return { id: null, status: 'failed', failureMessage: 'No payment found on this invoice in Stripe' };
      }
      try {
        const refund = await stripe.refunds.create(
          {
            ...(refs.paymentIntentId ? { payment_intent: refs.paymentIntentId } : { charge: refs.chargeId! }),
            amount: amountCents,
            reason: 'requested_by_customer',
            metadata,
          },
          { idempotencyKey }
        );
        const status = refund.status === 'succeeded' ? 'succeeded' : refund.status === 'failed' || refund.status === 'canceled' ? 'failed' : 'pending';
        return { id: refund.id, status, failureMessage: (refund as any).failure_reason ?? null };
      } catch (err) {
        const msg = err instanceof Stripe.errors.StripeError ? `Stripe: ${err.message}` : (err as Error).message;
        return { id: null, status: 'failed', failureMessage: msg };
      }
    },
  };
}

export function createSupabaseHoldRepo(admin: Admin): HoldRepo {
  return {
    async setHold(tutorId, onHold, reason, actor) {
      const { data: prev } = await admin
        .from('fin_tutor_settings')
        .select('on_hold, on_hold_reason')
        .eq('tutor_id', tutorId)
        .maybeSingle();
      const { error } = await admin.from('fin_tutor_settings').upsert(
        {
          tutor_id: tutorId,
          on_hold: onHold,
          on_hold_reason: onHold ? reason : null,
          on_hold_since: onHold ? new Date().toISOString() : null,
          on_hold_by: onHold ? actor.id : null,
          updated_by: actor.id,
        },
        { onConflict: 'tutor_id' }
      );
      if (error) throw new Error(error.message);
      await logFinanceActivity(admin, { id: actor.id, email: actor.email, name: null }, {
        action: onHold ? 'hold.on' : 'hold.release',
        entityType: 'tutor',
        entityId: tutorId,
        before: { on_hold: !!(prev as any)?.on_hold, reason: (prev as any)?.on_hold_reason ?? null },
        after: { on_hold: onHold, reason },
        note: reason,
      });
    },
  };
}
