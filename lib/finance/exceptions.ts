// The Exceptions queue: everything in finance that needs a person. Server only.
//
// Computed on read from the finance tables; nothing is stored except
// dismissals (fin_exception_dismissals) for items closed without a money
// change. Each item says what is wrong and links to where it is fixed.

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadBankDetails } from './bankDetails';
import { loadNames } from './data';
import { type Currency, formatMoney, roundTtd } from './money';

type Admin = SupabaseClient<any, 'public', any>;

export type ExceptionKind =
  | 'line_no_tutor'
  | 'line_no_class_price'
  | 'line_price_guessed'
  | 'amount_missing'
  | 'refund_failed'
  | 'refund_needs_review'
  | 'deposit_unmatched'
  | 'tutor_no_bank'
  | 'tutor_on_hold_due'
  | 'removal_refund_requested'
  | 'payment_no_booking';

export const EXCEPTION_LABEL: Record<ExceptionKind, string> = {
  line_no_tutor: 'Payment line with no tutor',
  line_no_class_price: 'No class price',
  line_price_guessed: 'Class price guessed from amount paid',
  amount_missing: 'Amount missing in the tutor’s currency',
  refund_failed: 'Refund failed',
  refund_needs_review: 'Refund needs review',
  deposit_unmatched: 'Mercury deposit not matched',
  tutor_no_bank: 'Tutor has no bank details',
  tutor_on_hold_due: 'Tutor on hold with money due',
  removal_refund_requested: 'Refund requested: student left a class',
  payment_no_booking: 'Paid 1:1 payment with no booking',
};

/** Which can be closed without a money change. */
export const DISMISSABLE = new Set<ExceptionKind>([
  'line_price_guessed',
  'refund_failed',
  'refund_needs_review',
  'deposit_unmatched',
  'removal_refund_requested',
  'payment_no_booking',
]);

export type ExceptionItem = {
  kind: ExceptionKind;
  refId: string;
  title: string;
  detail: string;
  date: string | null;
  href: string;
  /** In-page fix this item supports on the Exceptions page. */
  fix: 'line' | 'dismiss' | null;
};

export async function loadExceptions(admin: Admin, today: string): Promise<ExceptionItem[]> {
  const [linesRes, refundsRes, depositsRes, dismissRes, holdsRes, removalsRes, orphansRes] = await Promise.all([
    admin
      .from('fin_payment_lines')
      .select('id, tutor_id, student_id, class_name, paid_at, due_date, currency, owed_amount, allocated_amount, paid_amount, class_price_ttd, class_price_usd, class_price_source, source, payout_status, stripe_invoice_id')
      .in('payout_status', ['scheduled', 'in_batch'])
      .limit(20000),
    admin
      .from('fin_refunds')
      .select('id, stripe_invoice_id, student_id, tutor_id, amount_ttd, status, failure_message, tutor_effect, created_at')
      .or('status.eq.failed,tutor_effect.eq.needs_review')
      .order('created_at', { ascending: false })
      .limit(500),
    admin
      .from('fin_bank_transactions')
      .select('id, posted_date, amount, currency, description')
      .gt('amount', 0)
      .is('matched_line_id', null)
      .order('posted_date', { ascending: false })
      .limit(1000),
    admin.from('fin_exception_dismissals').select('kind, ref_id'),
    admin.from('fin_tutor_settings').select('tutor_id, on_hold_reason, payout_currency').eq('on_hold', true),
    admin
      .from('group_removals')
      .select('id, enrollment_id, student_id, tutor_id, refund_amount_ttd, status, created_at')
      .eq('refund_issued', false)
      .in('status', ['auto_processed', 'approved'])
      .order('created_at', { ascending: false })
      .limit(500),
    admin
      .from('payments')
      .select('id, payer_id, amount_ttd, provider, paid_at, created_at')
      .eq('status', 'succeeded')
      .is('booking_id', null)
      .order('created_at', { ascending: false })
      .limit(500),
  ]);
  if (linesRes.error) throw new Error(linesRes.error.message);

  const dismissed = new Set(((dismissRes.data ?? []) as any[]).map((d) => `${d.kind}|${d.ref_id}`));
  const lines = (linesRes.data ?? []) as any[];
  const holds = (holdsRes.data ?? []) as any[];

  // Open money per tutor per currency (for bank-detail and hold checks).
  const openByTutor = new Map<string, Record<Currency, number>>();
  const dueByTutor = new Map<string, Record<Currency, number>>();
  for (const l of lines) {
    if (!l.tutor_id || l.owed_amount == null) continue;
    const c: Currency = l.currency === 'USD' ? 'USD' : 'TTD';
    const unpaid = roundTtd(Number(l.owed_amount) - Number(l.paid_amount ?? 0));
    if (unpaid <= 0) continue;
    const o = openByTutor.get(l.tutor_id) ?? { TTD: 0, USD: 0 };
    o[c] = roundTtd(o[c] + unpaid);
    openByTutor.set(l.tutor_id, o);
    if (l.due_date <= today) {
      const d = dueByTutor.get(l.tutor_id) ?? { TTD: 0, USD: 0 };
      d[c] = roundTtd(d[c] + unpaid);
      dueByTutor.set(l.tutor_id, d);
    }
  }

  const tutorIds = Array.from(openByTutor.keys());
  const removals = (removalsRes.error ? [] : (removalsRes.data ?? [])) as any[];
  const orphans = (orphansRes.error ? [] : (orphansRes.data ?? [])) as any[];
  const refunds = (refundsRes.data ?? []) as any[];
  const [banks, names, enrollRes] = await Promise.all([
    loadBankDetails(admin, tutorIds),
    loadNames(admin, [
      ...lines.flatMap((l) => [l.tutor_id, l.student_id]),
      ...holds.map((h) => h.tutor_id),
      ...refunds.flatMap((r) => [r.student_id, r.tutor_id]),
      ...removals.flatMap((r) => [r.student_id, r.tutor_id]),
      ...orphans.map((o) => o.payer_id),
    ]),
    removals.length
      ? admin.from('group_enrollments').select('id, stripe_subscription_id').in('id', removals.map((r) => r.enrollment_id))
      : Promise.resolve({ data: [] as any[] }),
  ]);
  const nm = (id: string | null) => (id ? names.get(id)?.name ?? 'Unknown' : '—');
  const subByEnrollment = new Map(((enrollRes as any).data ?? []).map((e: any) => [e.id, e.stripe_subscription_id]));

  const items: ExceptionItem[] = [];
  const push = (it: ExceptionItem) => {
    if (!dismissed.has(`${it.kind}|${it.refId}`)) items.push(it);
  };

  for (const l of lines) {
    const who = `${nm(l.student_id)} · ${l.class_name || 'Class'}`;
    const lineHref = `/admin/finance/payments?line=${l.id}`;
    if (!l.tutor_id) {
      push({ kind: 'line_no_tutor', refId: l.id, title: who, detail: 'No tutor recorded, so nobody can be paid for it.', date: l.paid_at, href: lineHref, fix: 'line' });
    }
    if (l.source === 'stripe_invoice' && (l.class_price_ttd == null || Number(l.class_price_ttd) <= 0) && l.class_price_usd == null) {
      push({ kind: 'line_no_class_price', refId: l.id, title: who, detail: 'No class price on the Stripe price or subscription.', date: l.paid_at, href: lineHref, fix: 'line' });
    } else if (l.source === 'stripe_invoice' && l.class_price_source === 'amount_paid') {
      push({ kind: 'line_price_guessed', refId: l.id, title: who, detail: 'Price metadata missing: the class price was taken from what the student paid (fees included).', date: l.paid_at, href: lineHref, fix: 'line' });
    }
    if (l.owed_amount == null) {
      push({
        kind: 'amount_missing',
        refId: l.id,
        title: `${nm(l.tutor_id)} · ${who}`,
        detail: `${l.currency} amount missing: Stripe recorded no ${l.currency} amount for this payment. It cannot be paid until the real amount is entered.`,
        date: l.paid_at,
        href: lineHref,
        fix: 'line',
      });
    }
  }

  for (const r of refunds) {
    const failed = r.status === 'failed';
    push({
      kind: failed ? 'refund_failed' : 'refund_needs_review',
      refId: r.id,
      title: `${nm(r.student_id)} · ${formatMoney(r.amount_ttd, 'TTD')}`,
      detail: failed ? `Stripe did not refund it${r.failure_message ? `: ${r.failure_message}` : ''}.` : 'Refunded in Stripe, but the tutor’s money was not adjusted.',
      date: r.created_at,
      href: '/admin/finance/refunds',
      fix: 'dismiss',
    });
  }

  for (const d of (depositsRes.data ?? []) as any[]) {
    push({
      kind: 'deposit_unmatched',
      refId: d.id,
      title: `${formatMoney(d.amount, d.currency)} · ${d.description || 'Deposit'}`,
      detail: 'Landed in Mercury but is not matched to a student payment.',
      date: d.posted_date,
      href: '/admin/finance/mercury',
      fix: 'dismiss',
    });
  }

  for (const [tutorId, open] of Array.from(openByTutor.entries())) {
    const b = banks.get(tutorId);
    for (const c of ['TTD', 'USD'] as Currency[]) {
      if (open[c] > 0 && b && !b[c].last4) {
        push({
          kind: 'tutor_no_bank',
          refId: `${tutorId}|${c}`,
          title: `${nm(tutorId)} · ${formatMoney(open[c], c)} owed`,
          detail: `No ${c} bank details: ${b[c].missing}.`,
          date: null,
          href: `/admin/finance/wallets?tutor=${tutorId}`,
          fix: null,
        });
      }
    }
  }

  for (const h of holds) {
    const due = dueByTutor.get(h.tutor_id);
    if (!due || (due.TTD <= 0 && due.USD <= 0)) continue;
    const parts = (['TTD', 'USD'] as Currency[]).filter((c) => due[c] > 0).map((c) => formatMoney(due[c], c));
    push({
      kind: 'tutor_on_hold_due',
      refId: h.tutor_id,
      title: `${nm(h.tutor_id)} · ${parts.join(' · ')} due`,
      detail: `On hold: ${h.on_hold_reason ?? 'no reason'}. Release the hold or keep holding.`,
      date: null,
      href: `/admin/finance/wallets?tutor=${h.tutor_id}`,
      fix: null,
    });
  }

  for (const r of removals) {
    const sub = subByEnrollment.get(r.enrollment_id) as string | undefined;
    push({
      kind: 'removal_refund_requested',
      refId: r.id,
      title: `${nm(r.student_id)} left ${nm(r.tutor_id)}’s class`,
      detail: `Refund requested${r.refund_amount_ttd ? ` (${formatMoney(r.refund_amount_ttd, 'TTD')})` : ''}. Refund the invoice from the subscription’s payment history, then close this.`,
      date: r.created_at,
      href: sub ? `/admin/finance/subscriptions?sub=${sub}` : '/admin/finance/subscriptions',
      fix: 'dismiss',
    });
  }

  for (const o of orphans) {
    push({
      kind: 'payment_no_booking',
      refId: o.id,
      title: `${nm(o.payer_id)} · ${formatMoney(o.amount_ttd, 'TTD')} (${o.provider ?? '1:1'})`,
      detail: 'A 1:1 payment succeeded but no booking was made (slot conflict). Refund it from the old One-on-One page.',
      date: o.paid_at ?? o.created_at,
      href: '/admin/payments/one-on-one',
      fix: 'dismiss',
    });
  }

  return items.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
}
