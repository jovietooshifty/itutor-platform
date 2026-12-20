// Every payment a student has made, from every source, in one shape. Server only.
//
//   inv:  Stripe subscription invoices (fin_invoices) — paid, failed, pending,
//         void; joined to the tutor's line, payout and refunds in Finance (new).
//   man:  payments recorded by hand (fin_manual_payments) — also have a line.
//   pay:  1:1 / lesson payments (payments table). Their tutor pay is still
//         handled by the old 1:1 ledger, not Finance (new).
//   sp:   class payments not made through a Stripe invoice
//         (subscription_payments without stripe_invoice_id: credits, cash,
//         LuniPay). Also paid out by the old ledger.

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadNames } from './data';
import { type Currency, roundTtd } from './money';
import { isTeamOrTestProfile } from './stripeSync';

type Admin = SupabaseClient<any, 'public', any>;

export type PaymentStatus = 'paid' | 'failed' | 'pending' | 'refunded' | 'part_refunded' | 'void';
export type TutorPayStatus =
  | 'open'
  | 'part_paid'
  | 'in_prepared_payout'
  | 'sent'
  | 'cancelled'
  | 'amount_missing'
  | 'old_system'
  | 'none';

export const PAY_STATUS_LABEL: Record<PaymentStatus, string> = {
  paid: 'Paid',
  failed: 'Failed',
  pending: 'Pending',
  refunded: 'Refunded',
  part_refunded: 'Part refunded',
  void: 'Void',
};

export const TUTOR_PAY_LABEL: Record<TutorPayStatus, string> = {
  open: 'Open',
  part_paid: 'Part paid',
  in_prepared_payout: 'In a prepared payout',
  sent: 'Sent',
  cancelled: 'Cancelled',
  amount_missing: 'Amount missing',
  old_system: 'Old 1:1 system',
  none: '—',
};

export type StudentPayment = {
  key: string;
  source: 'stripe_invoice' | 'manual' | 'one_on_one' | 'lesson';
  date: string | null;
  studentId: string | null;
  studentName: string;
  tutorId: string | null;
  tutorName: string;
  className: string | null;
  amount: number;
  currency: Currency;
  method: string;
  status: PaymentStatus;
  refunded: number;
  credits: number;
  discount: number;
  lineId: string | null;
  tutorCurrency: Currency | null;
  tutorOwed: number | null;
  tutorPay: TutorPayStatus;
  stripeInvoiceId: string | null;
  stripeUrl: string | null;
  isTeamOrTest: boolean;
};

export type PaymentFilters = {
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD
  studentId?: string | null;
  tutorId?: string | null;
  className?: string | null;
  status?: PaymentStatus | null;
  method?: string | null;
  currency?: Currency | null;
  hideTest?: boolean;
  q?: string | null;
};

export function tutorPayStatus(l: {
  owed_amount: number | null;
  allocated_amount: number;
  paid_amount: number;
  payout_status: string;
} | null): TutorPayStatus {
  if (!l) return 'none';
  if (l.payout_status === 'cancelled') return 'cancelled';
  if (l.payout_status === 'paid') return 'sent';
  if (l.owed_amount == null) return 'amount_missing';
  if (l.allocated_amount > l.paid_amount) return 'in_prepared_payout';
  if (l.paid_amount > 0) return 'part_paid';
  return 'open';
}

function refundStatus(amount: number, refunded: number, base: PaymentStatus): PaymentStatus {
  if (base !== 'paid' || refunded <= 0) return base;
  return refunded >= amount - 0.005 ? 'refunded' : 'part_refunded';
}

export function invoiceStatus(i: { stripe_status: string; payment_failed: boolean }): PaymentStatus {
  if (i.stripe_status === 'paid') return 'paid';
  if (i.stripe_status === 'void') return 'void';
  if (i.stripe_status === 'uncollectible' || i.payment_failed) return 'failed';
  return 'pending';
}

export function invoiceMethod(amountPaid: number, credits: number, discount: number): string {
  const parts: string[] = [];
  if (amountPaid > 0) parts.push('Card');
  if (credits > 0) parts.push('Credits');
  if (discount > 0) parts.push('Coupon');
  return parts.join(' + ') || 'Card';
}

const endOfDay = (d: string) => `${d}T23:59:59.999-04:00`;
const startOfDay = (d: string) => `${d}T00:00:00-04:00`;

export async function loadStudentPayments(admin: Admin, f: PaymentFilters): Promise<StudentPayment[]> {
  const from = startOfDay(f.from);
  const to = endOfDay(f.to);

  const [invRes, manRes, payRes, spRes] = await Promise.all([
    admin
      .from('fin_invoices')
      .select('stripe_invoice_id, student_id, tutor_id, class_name, currency, amount_due, amount_paid, discount_total, credits_total, stripe_status, payment_failed, hosted_invoice_url, created_at_stripe, paid_at, is_team_or_test')
      .gte('created_at_stripe', from)
      .lte('created_at_stripe', to)
      .limit(10000),
    admin
      .from('fin_manual_payments')
      .select('id, student_id, tutor_id, class_name, amount, currency, received_on, method, line_id')
      .gte('received_on', f.from)
      .lte('received_on', f.to)
      .limit(10000),
    admin
      .from('payments')
      .select('id, booking_id, payer_id, provider, amount_ttd, status, total_refunded_ttd, paid_at, created_at')
      .gte('created_at', from)
      .lte('created_at', to)
      .limit(10000),
    admin
      .from('subscription_payments')
      .select('id, student_id, group_id, amount_ttd, credits_applied_ttd, status, payment_method, paid_at, created_at, stripe_invoice_id')
      .is('stripe_invoice_id', null)
      .gte('created_at', from)
      .lte('created_at', to)
      .limit(10000),
  ]);
  if (invRes.error) throw new Error(invRes.error.message);
  if (manRes.error) throw new Error(manRes.error.message);
  const invoices = (invRes.data ?? []) as any[];
  const manual = (manRes.data ?? []) as any[];
  // The old tables are read best-effort: a column difference there must not
  // take the whole page down.
  const oneOnOne = (payRes.error ? [] : payRes.data ?? []) as any[];
  const lessons = (spRes.error ? [] : spRes.data ?? []) as any[];

  // Lines and refunds for Finance (new) payments.
  const invoiceIds = invoices.map((i) => i.stripe_invoice_id);
  const manualLineIds = manual.map((m) => m.line_id).filter(Boolean);
  const lineCols = 'id, stripe_invoice_id, currency, owed_amount, allocated_amount, paid_amount, payout_status';
  const linesByInvoice = new Map<string, any>();
  const linesById = new Map<string, any>();
  const refundsByInvoice = new Map<string, number>();
  for (let i = 0; i < invoiceIds.length; i += 300) {
    const chunk = invoiceIds.slice(i, i + 300);
    const [{ data: ls }, { data: rs }] = await Promise.all([
      admin.from('fin_payment_lines').select(lineCols).in('stripe_invoice_id', chunk),
      admin.from('fin_refunds').select('stripe_invoice_id, amount_ttd, status').in('stripe_invoice_id', chunk).in('status', ['succeeded', 'pending']),
    ]);
    for (const l of (ls ?? []) as any[]) linesByInvoice.set(l.stripe_invoice_id, l);
    for (const r of (rs ?? []) as any[]) refundsByInvoice.set(r.stripe_invoice_id, roundTtd((refundsByInvoice.get(r.stripe_invoice_id) ?? 0) + Number(r.amount_ttd)));
  }
  for (let i = 0; i < manualLineIds.length; i += 300) {
    const { data: ls } = await admin.from('fin_payment_lines').select(lineCols).in('id', manualLineIds.slice(i, i + 300));
    for (const l of (ls ?? []) as any[]) linesById.set(l.id, l);
  }

  // Tutors and classes for the old tables.
  const bookingIds = oneOnOne.map((p) => p.booking_id).filter(Boolean);
  const groupIds = Array.from(new Set(lessons.map((s) => s.group_id).filter(Boolean)));
  const [bookingsRes, groupsRes] = await Promise.all([
    bookingIds.length ? admin.from('bookings').select('id, tutor_id').in('id', bookingIds.slice(0, 2000)) : Promise.resolve({ data: [] as any[] }),
    groupIds.length ? admin.from('groups').select('id, name, tutor_id').in('id', groupIds.slice(0, 2000)) : Promise.resolve({ data: [] as any[] }),
  ]);
  const bookingTutor = new Map(((bookingsRes as any).data ?? []).map((b: any) => [b.id, b.tutor_id]));
  const groups = new Map(((groupsRes as any).data ?? []).map((g: any) => [g.id, g]));

  const peopleIds = [
    ...invoices.flatMap((i) => [i.student_id, i.tutor_id]),
    ...manual.flatMap((m) => [m.student_id, m.tutor_id]),
    ...oneOnOne.map((p) => p.payer_id),
    ...oneOnOne.map((p) => bookingTutor.get(p.booking_id) as string),
    ...lessons.map((s) => s.student_id),
    ...lessons.map((s) => (groups.get(s.group_id) as any)?.tutor_id),
  ].filter(Boolean) as string[];
  const names = await loadNames(admin, peopleIds);
  const uniq = Array.from(new Set(peopleIds));
  const testFlags = new Map<string, boolean>();
  for (let i = 0; i < uniq.length; i += 300) {
    const { data } = await admin
      .from('profiles')
      .select('id, email, role, is_reviewer, is_dev_account')
      .in('id', uniq.slice(i, i + 300));
    for (const p of (data ?? []) as any[]) testFlags.set(p.id, isTeamOrTestProfile(p));
  }
  const nm = (id: string | null | undefined) => (id ? names.get(id)?.name ?? 'Unknown' : '—');

  const out: StudentPayment[] = [];

  for (const i of invoices) {
    const amount = Number(i.amount_paid) > 0 ? Number(i.amount_paid) : Number(i.amount_due);
    const line = linesByInvoice.get(i.stripe_invoice_id) ?? null;
    const refunded = refundsByInvoice.get(i.stripe_invoice_id) ?? 0;
    const lineNorm = line && { ...line, owed_amount: line.owed_amount == null ? null : Number(line.owed_amount), allocated_amount: Number(line.allocated_amount), paid_amount: Number(line.paid_amount) };
    out.push({
      key: `inv:${i.stripe_invoice_id}`,
      source: 'stripe_invoice',
      date: i.paid_at ?? i.created_at_stripe,
      studentId: i.student_id,
      studentName: nm(i.student_id),
      tutorId: i.tutor_id,
      tutorName: nm(i.tutor_id),
      className: i.class_name,
      amount: roundTtd(amount),
      currency: i.currency === 'USD' ? 'USD' : 'TTD',
      method: invoiceMethod(Number(i.amount_paid), Number(i.credits_total), Number(i.discount_total)),
      status: refundStatus(Number(i.amount_paid), refunded, invoiceStatus(i)),
      refunded,
      credits: Number(i.credits_total),
      discount: Number(i.discount_total),
      lineId: line?.id ?? null,
      tutorCurrency: line ? (line.currency === 'USD' ? 'USD' : 'TTD') : null,
      tutorOwed: lineNorm?.owed_amount ?? null,
      tutorPay: tutorPayStatus(lineNorm),
      stripeInvoiceId: i.stripe_invoice_id,
      stripeUrl: `https://dashboard.stripe.com/test/invoices/${i.stripe_invoice_id}`,
      isTeamOrTest: !!i.is_team_or_test || !!testFlags.get(i.student_id),
    });
  }

  for (const m of manual) {
    const line = m.line_id ? linesById.get(m.line_id) ?? null : null;
    const lineNorm = line && { ...line, owed_amount: line.owed_amount == null ? null : Number(line.owed_amount), allocated_amount: Number(line.allocated_amount), paid_amount: Number(line.paid_amount) };
    out.push({
      key: `man:${m.id}`,
      source: 'manual',
      date: `${m.received_on}T16:00:00.000Z`,
      studentId: m.student_id,
      studentName: nm(m.student_id),
      tutorId: m.tutor_id,
      tutorName: nm(m.tutor_id),
      className: m.class_name,
      amount: Number(m.amount),
      currency: m.currency === 'USD' ? 'USD' : 'TTD',
      method: m.method === 'bank_transfer' ? 'Bank transfer' : m.method === 'cash' ? 'Cash' : 'Other',
      status: 'paid',
      refunded: 0,
      credits: 0,
      discount: 0,
      lineId: line?.id ?? null,
      tutorCurrency: line ? (line.currency === 'USD' ? 'USD' : 'TTD') : null,
      tutorOwed: lineNorm?.owed_amount ?? null,
      tutorPay: tutorPayStatus(lineNorm),
      stripeInvoiceId: null,
      stripeUrl: null,
      isTeamOrTest: !!testFlags.get(m.student_id),
    });
  }

  for (const p of oneOnOne) {
    const base: PaymentStatus =
      p.status === 'succeeded' || p.status === 'refunded' || p.status === 'partially_refunded'
        ? 'paid'
        : p.status === 'failed'
          ? 'failed'
          : p.status === 'cancelled'
            ? 'void'
            : 'pending';
    const tutorId = (bookingTutor.get(p.booking_id) as string) ?? null;
    out.push({
      key: `pay:${p.id}`,
      source: 'one_on_one',
      date: p.paid_at ?? p.created_at,
      studentId: p.payer_id,
      studentName: nm(p.payer_id),
      tutorId,
      tutorName: nm(tutorId),
      className: '1:1 lesson',
      amount: Number(p.amount_ttd ?? 0),
      currency: 'TTD',
      method: p.provider === 'stripe' ? 'Card (Stripe)' : p.provider ? `Card (${p.provider})` : 'Card',
      status: refundStatus(Number(p.amount_ttd ?? 0), Number(p.total_refunded_ttd ?? 0), base),
      refunded: Number(p.total_refunded_ttd ?? 0),
      credits: 0,
      discount: 0,
      lineId: null,
      tutorCurrency: null,
      tutorOwed: null,
      tutorPay: base === 'paid' ? 'old_system' : 'none',
      stripeInvoiceId: null,
      stripeUrl: null,
      isTeamOrTest: !!testFlags.get(p.payer_id),
    });
  }

  for (const s of lessons) {
    const g = groups.get(s.group_id) as any;
    const base: PaymentStatus =
      s.status === 'PAID' ? 'paid' : s.status === 'REFUNDED' ? 'refunded' : s.status === 'PARTIALLY_REFUNDED' ? 'part_refunded' : s.status === 'PENDING' ? 'pending' : 'failed';
    const credits = Number(s.credits_applied_ttd ?? 0);
    out.push({
      key: `sp:${s.id}`,
      source: 'lesson',
      date: s.paid_at ?? s.created_at,
      studentId: s.student_id,
      studentName: nm(s.student_id),
      tutorId: g?.tutor_id ?? null,
      tutorName: nm(g?.tutor_id),
      className: g?.name ?? 'Class',
      amount: Number(s.amount_ttd ?? 0),
      currency: 'TTD',
      method: s.payment_method === 'credits' ? 'Credits' : s.payment_method === 'cash' ? 'Cash' : credits > 0 ? 'Card + Credits' : 'Card',
      status: base,
      refunded: base === 'refunded' ? Number(s.amount_ttd ?? 0) : 0,
      credits,
      discount: 0,
      lineId: null,
      tutorCurrency: null,
      tutorOwed: null,
      tutorPay: base === 'paid' ? 'old_system' : 'none',
      stripeInvoiceId: null,
      stripeUrl: null,
      isTeamOrTest: !!testFlags.get(s.student_id),
    });
  }

  const q = (f.q ?? '').trim().toLowerCase();
  const cls = (f.className ?? '').trim().toLowerCase();
  return out
    .filter((p) => {
      if (f.studentId && p.studentId !== f.studentId) return false;
      if (f.tutorId && p.tutorId !== f.tutorId) return false;
      if (cls && !(p.className ?? '').toLowerCase().includes(cls)) return false;
      if (f.status && p.status !== f.status) return false;
      if (f.method && !p.method.toLowerCase().includes(f.method.toLowerCase())) return false;
      if (f.currency && p.currency !== f.currency) return false;
      if (f.hideTest && p.isTeamOrTest) return false;
      if (q) {
        const hay = `${p.studentName} ${p.tutorName} ${p.className ?? ''} ${p.stripeInvoiceId ?? ''} ${p.method}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
}

export function paymentTotals(rows: StudentPayment[]) {
  const t: Record<Currency, { count: number; collected: number; refunded: number; credits: number; failed: number; pending: number }> = {
    TTD: { count: 0, collected: 0, refunded: 0, credits: 0, failed: 0, pending: 0 },
    USD: { count: 0, collected: 0, refunded: 0, credits: 0, failed: 0, pending: 0 },
  };
  for (const r of rows) {
    const x = t[r.currency];
    x.count += 1;
    if (r.status === 'paid' || r.status === 'refunded' || r.status === 'part_refunded') x.collected = roundTtd(x.collected + r.amount);
    if (r.status === 'failed') x.failed = roundTtd(x.failed + r.amount);
    if (r.status === 'pending') x.pending = roundTtd(x.pending + r.amount);
    x.refunded = roundTtd(x.refunded + r.refunded);
    x.credits = roundTtd(x.credits + r.credits);
  }
  return t;
}

export const PAYMENTS_CSV_HEADER = [
  'date', 'student', 'tutor', 'class', 'amount', 'currency', 'method', 'status', 'refunded', 'credits',
  'tutor line', 'tutor payout status', 'stripe invoice', 'source',
];

export function paymentsCsv(rows: StudentPayment[]): string {
  const cell = (v: unknown) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [PAYMENTS_CSV_HEADER.join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.date ? r.date.slice(0, 10) : '',
        r.studentName,
        r.tutorName,
        r.className ?? '',
        r.amount.toFixed(2),
        r.currency,
        r.method,
        PAY_STATUS_LABEL[r.status],
        r.refunded ? r.refunded.toFixed(2) : '',
        r.credits ? r.credits.toFixed(2) : '',
        r.tutorOwed != null && r.tutorCurrency ? `${r.tutorCurrency} ${r.tutorOwed.toFixed(2)}` : '',
        TUTOR_PAY_LABEL[r.tutorPay],
        r.stripeInvoiceId ?? '',
        r.source,
      ]
        .map(cell)
        .join(',')
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}
