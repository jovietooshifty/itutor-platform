// =====================================================
// PAYMENT RECEIPT — shared data + rendering
// =====================================================
// Single source of truth for receipt content, used by BOTH:
//   * the emailed receipt sent from the Stripe webhook
//   * GET /api/payments/stripe/[paymentId]/receipt (print-to-PDF)
//
// Deliberately one module: the fields and the markup are defined once,
// so the emailed copy and the downloadable copy cannot drift apart.
// If you add a line to the receipt, both get it.
//
// buildReceiptData() re-reads the payment by id rather than taking
// pre-loaded objects. That's one extra query in the webhook, traded for
// a guarantee that the email and the PDF are rendered from identical
// data — which matters more than the query, since these are the numbers
// a customer keeps.
// =====================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { cashPaidTtd, creditsAppliedTtd, creditsCol, withOptionalCredits } from '@/lib/credits/cash';

type AdminClient = SupabaseClient<any, 'public', 'public', any, any>;

const BRAND_GREEN = '#199356';

export interface ReceiptData {
  paymentId: string;
  /** Stripe PaymentIntent id — what the customer quotes in a dispute. */
  transactionId: string;
  paidAt: string | null;
  currency: string;
  /** Tutor's rate for the session, before the processing fee. */
  amount: number;
  processingFee: number;
  total: number;
  studentName: string;
  payerName: string;
  payerEmail: string | null;
  /** True when a parent paid for a child (billing_mode='parent_required'). */
  payerIsNotStudent: boolean;
  tutorName: string;
  /** Needed for the tutor's "new booking" notification. */
  tutorEmail: string | null;
  subject: string;
  sessionStartAt: string | null;
  durationMinutes: number | null;
  bookingId: string | null;
}

/**
 * Assembles receipt data for a payment. Returns null if the payment
 * doesn't exist or has no booking attached (e.g. an orphaned
 * slot-conflict refund row), in which case there is nothing to receipt.
 */
export async function buildReceiptData(
  admin: AdminClient,
  paymentId: string
): Promise<ReceiptData | null> {
  const { data: payment, error } = await admin
    .from('payments')
    .select(
      'id, booking_id, payer_id, amount_ttd, charged_processing_fee_ttd, paid_at, stripe_payment_intent_id, provider_reference, status'
    )
    .eq('id', paymentId)
    .maybeSingle();

  if (error || !payment || !payment.booking_id) return null;

  const { data: booking } = await admin
    .from('bookings')
    .select(
      'id, student_id, tutor_id, subject_id, duration_minutes, price_ttd, currency, requested_start_at, confirmed_start_at'
    )
    .eq('id', payment.booking_id)
    .maybeSingle();

  if (!booking) return null;

  const ids = Array.from(
    new Set([booking.student_id, booking.tutor_id, payment.payer_id].filter(Boolean))
  );

  const [{ data: people }, { data: subject }] = await Promise.all([
    admin.from('profiles').select('id, full_name, display_name, email').in('id', ids),
    admin.from('subjects').select('name, label').eq('id', booking.subject_id).maybeSingle(),
  ]);

  const find = (id: string | null) =>
    (people ?? []).find((p: any) => p.id === id) as
      | { full_name?: string; display_name?: string; email?: string }
      | undefined;

  const student = find(booking.student_id);
  const tutor = find(booking.tutor_id);
  const payer = find(payment.payer_id);

  const total = Number(payment.amount_ttd ?? 0);
  // Prefer the fee we actually charged (recorded at initiate time). Falling
  // back to total - price keeps older rows renderable rather than showing 0.
  const processingFee =
    payment.charged_processing_fee_ttd != null
      ? Number(payment.charged_processing_fee_ttd)
      : Math.max(0, Math.round((total - Number(booking.price_ttd ?? 0)) * 100) / 100);

  return {
    paymentId: payment.id,
    transactionId:
      payment.stripe_payment_intent_id || payment.provider_reference || payment.id,
    paidAt: payment.paid_at ?? null,
    currency: booking.currency || 'TTD',
    amount: Number(booking.price_ttd ?? 0),
    processingFee,
    total,
    studentName: student?.display_name || student?.full_name || 'Student',
    payerName: payer?.display_name || payer?.full_name || 'Payer',
    payerEmail: payer?.email ?? null,
    payerIsNotStudent: payment.payer_id !== booking.student_id,
    tutorName: tutor?.display_name || tutor?.full_name || 'Tutor',
    tutorEmail: tutor?.email ?? null,
    subject: subject?.label || subject?.name || 'Tutoring session',
    sessionStartAt: booking.confirmed_start_at || booking.requested_start_at || null,
    durationMinutes: booking.duration_minutes ?? null,
    bookingId: booking.id,
  };
}

function fmtMoney(n: number, currency: string) {
  return `$${n.toFixed(2)} ${currency}`;
}

function fmtDateTime(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/Port_of_Spain',
    timeZoneName: 'short',
  });
}

function fmtDate(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/Port_of_Spain',
  });
}

/** Escapes user-supplied values before they land in the HTML. */
function esc(s: string | null | undefined) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function receiptSubject(d: ReceiptData) {
  return `Your iTutor receipt — ${d.subject} with ${d.tutorName}`;
}

export function tutorBookingSubject(d: ReceiptData) {
  return `New booking: ${d.subject} with ${d.studentName}`;
}

// =====================================================
// GROUP SUBSCRIPTION RECEIPT
// =====================================================
// Separate shape from ReceiptData because a subscription has no session
// slot: the money buys a month of a recurring class, not one lesson.
// Shares the formatting helpers so both receipts look like one product.

export interface SubscriptionReceiptData {
  subscriptionPaymentId: string;
  transactionId: string;
  paidAt: string | null;
  currency: string;
  /** Tutor's monthly price, before the processing fee. */
  amount: number;
  /** Part of `amount` paid with iTutor credits (migration 268). */
  creditsApplied: number;
  processingFee: number;
  /** What the card was charged: amount − credits + fee. */
  total: number;
  /** subscription_payments.type — 'credit_month' is a one-off month. */
  paymentType: string;
  studentName: string;
  studentEmail: string | null;
  tutorName: string;
  tutorEmail: string | null;
  className: string;
  periodStart: string | null;
  periodEnd: string | null;
  groupId: string;
}

export async function buildSubscriptionReceiptData(
  admin: AdminClient,
  subscriptionPaymentId: string
): Promise<SubscriptionReceiptData | null> {
  const { data: sp, error } = await withOptionalCredits((on) =>
    admin
      .from('subscription_payments')
      .select(
        'id, type, enrollment_id, group_id, student_id, amount_ttd, charged_processing_fee_ttd, paid_at, period_start, period_end, stripe_payment_intent_id, stripe_invoice_id' +
          creditsCol(on)
      )
      .eq('id', subscriptionPaymentId)
      .maybeSingle()
  );

  if (error || !sp) return null;

  const { data: group } = await admin
    .from('groups')
    .select('id, name, tutor_id')
    .eq('id', sp.group_id)
    .maybeSingle();

  const ids = Array.from(new Set([sp.student_id, group?.tutor_id].filter(Boolean)));
  const { data: people } = await admin
    .from('profiles')
    .select('id, full_name, display_name, email')
    .in('id', ids as string[]);

  const find = (id: string | null | undefined) =>
    (people ?? []).find((p: any) => p.id === id) as
      | { full_name?: string; display_name?: string; email?: string }
      | undefined;

  const student = find(sp.student_id);
  const tutor = find(group?.tutor_id);

  const base = Number(sp.amount_ttd ?? 0);
  const fee = Number(sp.charged_processing_fee_ttd ?? 0);

  return {
    subscriptionPaymentId: sp.id,
    transactionId: sp.stripe_invoice_id || sp.stripe_payment_intent_id || sp.id,
    paidAt: sp.paid_at ?? null,
    currency: 'TTD',
    amount: base,
    creditsApplied: creditsAppliedTtd(sp),
    processingFee: fee,
    total: cashPaidTtd(sp),
    paymentType: String(sp.type ?? ''),
    studentName: student?.display_name || student?.full_name || 'Student',
    studentEmail: student?.email ?? null,
    tutorName: tutor?.display_name || tutor?.full_name || 'Tutor',
    tutorEmail: tutor?.email ?? null,
    className: group?.name || 'Group class',
    periodStart: sp.period_start ?? null,
    periodEnd: sp.period_end ?? null,
    groupId: sp.group_id,
  };
}

export function subscriptionReceiptSubject(d: SubscriptionReceiptData) {
  return `Your iTutor receipt — ${d.className}`;
}

export function renderSubscriptionReceiptHtml(
  d: SubscriptionReceiptData,
  opts: { appUrl?: string; forEmail?: boolean } = {}
): string {
  const { appUrl, forEmail = false } = opts;
  // A crash course (migration 285): one payment for the whole course.
  const isCourse = d.paymentType === 'course_fee';

  const rows: Array<[string, string]> = [
    ['Receipt / Transaction ID', d.transactionId],
    ['Date of payment', fmtDate(d.paidAt)],
    ['Student', d.studentName],
    ['Tutor', d.tutorName],
    ['Class', d.className],
    [isCourse ? 'Course access' : 'Billing period', `${fmtDate(d.periodStart)} – ${fmtDate(d.periodEnd)}`],
  ];

  const detailRows = rows
    .map(
      ([k, v]) => `
      <tr>
        <td style="padding:8px 0;color:#6b7280;font-size:14px;">${esc(k)}</td>
        <td style="padding:8px 0;color:#111827;font-size:14px;font-weight:600;text-align:right;">${esc(v)}</td>
      </tr>`
    )
    .join('');

  return `
  <div style="font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#ffffff;color:#111827;max-width:560px;margin:0 auto;padding:24px;">
    <div style="border-bottom:3px solid ${BRAND_GREEN};padding-bottom:16px;margin-bottom:24px;">
      <div style="font-size:22px;font-weight:800;color:${BRAND_GREEN};">iTutor</div>
      <div style="font-size:13px;color:#6b7280;margin-top:2px;">${isCourse ? 'Course receipt' : 'Class subscription receipt'}</div>
    </div>

    <p style="font-size:15px;line-height:1.6;margin:0 0 20px;">
      Hi ${esc(d.studentName)}, thanks for your payment. You're enrolled in
      <strong>${esc(d.className)}</strong>.
    </p>

    <table style="width:100%;border-collapse:collapse;margin-bottom:8px;">
      ${detailRows}
    </table>

    <table style="width:100%;border-collapse:collapse;border-top:1px solid #e5e7eb;margin-top:16px;">
      <tr>
        <td style="padding:10px 0 4px;color:#6b7280;font-size:14px;">${isCourse ? 'Course fee (whole course)' : 'Monthly class fee'}</td>
        <td style="padding:10px 0 4px;color:#111827;font-size:14px;text-align:right;">${fmtMoney(d.amount, d.currency)}</td>
      </tr>${
        d.creditsApplied > 0
          ? `
      <tr>
        <td style="padding:4px 0;color:#6b7280;font-size:14px;">iTutor credits applied</td>
        <td style="padding:4px 0;color:${BRAND_GREEN};font-size:14px;text-align:right;">−${fmtMoney(d.creditsApplied, d.currency)}</td>
      </tr>`
          : ''
      }
      <tr>
        <td style="padding:4px 0;color:#6b7280;font-size:14px;">Processing fee</td>
        <td style="padding:4px 0;color:#111827;font-size:14px;text-align:right;">${fmtMoney(d.processingFee, d.currency)}</td>
      </tr>
      <tr>
        <td style="padding:12px 0 0;border-top:1px solid #e5e7eb;font-size:17px;font-weight:800;">Total charged</td>
        <td style="padding:12px 0 0;border-top:1px solid #e5e7eb;font-size:17px;font-weight:800;text-align:right;color:${BRAND_GREEN};">${fmtMoney(d.total, d.currency)}</td>
      </tr>
    </table>

    <div style="margin-top:20px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;padding:14px;">
      <p style="margin:0;font-size:13px;line-height:1.6;color:#374151;">${
        isCourse
          ? `<strong>This is a one-time payment, not a subscription.</strong> It covers
        the whole course and you will never be charged again for it. If the tutor
        cancels the course or removes you before it ends, you are refunded in full.`
          : d.paymentType === 'credit_month'
          ? `<strong>This is a one-month purchase.</strong> It does not renew. To keep
        your place after this month, subscribe from the class page.`
          : d.creditsApplied > 0
            ? `<strong>This is a recurring payment.</strong> Credits covered part of
        this month only; from next month you'll be charged the full monthly price
        until the class ends or you cancel. You can cancel any time from your
        account — you'll keep access for the period you've already paid for.`
            : `<strong>This is a recurring payment.</strong> You'll be charged
        ${fmtMoney(d.total, d.currency)} each month until the class ends or you
        cancel. You can cancel any time from your account — you'll keep access
        for the period you've already paid for.`
      }
      </p>
    </div>

    ${
      appUrl && !forEmail
        ? `<div style="margin-top:24px;">
             <a href="${esc(appUrl)}/student/subscriptions"
                style="display:inline-block;background:${BRAND_GREEN};color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700;font-size:14px;">
               Manage my subscriptions
             </a>
           </div>`
        : ''
    }

    <p style="font-size:12px;color:#9ca3af;line-height:1.6;margin:28px 0 0;border-top:1px solid #e5e7eb;padding-top:16px;">
      Keep this receipt for your records. Quote the transaction ID above in any
      billing query. Payments are processed securely by Stripe.${forEmail ? '' : '<br />iTutor · Trinidad &amp; Tobago'}
    </p>
  </div>`;
}

/** "Someone joined your class" for the tutor. No amounts, same as bookings. */
export function renderTutorNewMemberHtml(
  d: SubscriptionReceiptData,
  opts: { appUrl?: string; forEmail?: boolean } = {}
): string {
  const { appUrl, forEmail = false } = opts;
  return `
  <div style="font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#ffffff;color:#111827;max-width:560px;margin:0 auto;padding:24px;">
    <div style="border-bottom:3px solid ${BRAND_GREEN};padding-bottom:16px;margin-bottom:24px;">
      <div style="font-size:22px;font-weight:800;color:${BRAND_GREEN};">iTutor</div>
      <div style="font-size:13px;color:#6b7280;margin-top:2px;">New student enrolled</div>
    </div>
    <p style="font-size:15px;line-height:1.6;margin:0 0 20px;">
      Hi ${esc(d.tutorName)}, <strong>${esc(d.studentName)}</strong> has joined
      <strong>${esc(d.className)}</strong> and their first payment has cleared.
    </p>
    ${
      appUrl && !forEmail
        ? `<div style="margin-top:8px;">
             <a href="${esc(appUrl)}/tutor/classes/${esc(d.groupId)}?tab=roster"
                style="display:inline-block;background:${BRAND_GREEN};color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700;font-size:14px;">
               View class roster
             </a>
           </div>`
        : ''
    }
    <p style="font-size:12px;color:#9ca3af;line-height:1.6;margin:28px 0 0;border-top:1px solid #e5e7eb;padding-top:16px;">
      Your earnings for this class are shown in your tutor dashboard.${forEmail ? '' : '<br />iTutor · Trinidad &amp; Tobago'}
    </p>
  </div>`;
}

/**
 * "You have a new booking" email for the TUTOR.
 *
 * Deliberately shows NO money. The tutor's earnings are not the student's
 * total — the gap is platform commission plus the processing fee — so
 * quoting either figure here invites a support ticket. Earnings live in
 * the tutor dashboard, which is the single place they're computed.
 *
 * Shares this module with the receipt so the session facts (subject,
 * date/time, duration) are formatted identically in both emails.
 */
export function renderTutorBookingHtml(
  d: ReceiptData,
  opts: { appUrl?: string; forEmail?: boolean } = {}
): string {
  const { appUrl, forEmail = false } = opts;

  const rows: Array<[string, string]> = [
    ['Student', d.studentName],
    ['Subject', d.subject],
    ['Session date & time', fmtDateTime(d.sessionStartAt)],
    ['Duration', d.durationMinutes ? `${d.durationMinutes} minutes` : '—'],
  ];

  const detailRows = rows
    .map(
      ([k, v]) => `
      <tr>
        <td style="padding:8px 0;color:#6b7280;font-size:14px;">${esc(k)}</td>
        <td style="padding:8px 0;color:#111827;font-size:14px;font-weight:600;text-align:right;">${esc(v)}</td>
      </tr>`
    )
    .join('');

  return `
  <div style="font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#ffffff;color:#111827;max-width:560px;margin:0 auto;padding:24px;">
    <div style="border-bottom:3px solid ${BRAND_GREEN};padding-bottom:16px;margin-bottom:24px;">
      <div style="font-size:22px;font-weight:800;color:${BRAND_GREEN};">iTutor</div>
      <div style="font-size:13px;color:#6b7280;margin-top:2px;">New booking confirmed</div>
    </div>

    <p style="font-size:15px;line-height:1.6;margin:0 0 20px;">
      Hi ${esc(d.tutorName)}, you have a new confirmed booking. The session is
      paid for and locked into your calendar.
    </p>

    <table style="width:100%;border-collapse:collapse;">
      ${detailRows}
    </table>

    ${
      appUrl && !forEmail
        ? `<div style="margin-top:28px;">
             <a href="${esc(appUrl)}/tutor/sessions"
                style="display:inline-block;background:${BRAND_GREEN};color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700;font-size:14px;">
               View in my sessions
             </a>
           </div>`
        : ''
    }

    <p style="font-size:12px;color:#9ca3af;line-height:1.6;margin:28px 0 0;border-top:1px solid #e5e7eb;padding-top:16px;">
      Your earnings for this session are shown in your tutor dashboard.${forEmail ? '' : '<br />iTutor · Trinidad &amp; Tobago'}
    </p>
  </div>`;
}

/**
 * Renders the receipt.
 *
 * `forPrint` wraps it as a standalone document with print styles and
 * triggers the browser print dialog, which is how the download button
 * produces a PDF without pulling in a PDF library. Without it, the
 * markup is a self-contained email body (inline styles, table layout —
 * no external CSS, since mail clients drop it).
 */
export function renderReceiptHtml(
  d: ReceiptData,
  opts: { forPrint?: boolean; appUrl?: string; forEmail?: boolean } = {}
): string {
  const { forPrint = false, appUrl, forEmail = false } = opts;

  const rows: Array<[string, string]> = [
    ['Receipt / Transaction ID', d.transactionId],
    ['Date of payment', fmtDate(d.paidAt)],
    ['Student', d.studentName],
    ...(d.payerIsNotStudent
      ? ([['Paid by', d.payerName]] as Array<[string, string]>)
      : []),
    ['Tutor', d.tutorName],
    ['Subject', d.subject],
    ['Session date & time', fmtDateTime(d.sessionStartAt)],
    ['Duration', d.durationMinutes ? `${d.durationMinutes} minutes` : '—'],
  ];

  const detailRows = rows
    .map(
      ([k, v]) => `
      <tr>
        <td style="padding:8px 0;color:#6b7280;font-size:14px;">${esc(k)}</td>
        <td style="padding:8px 0;color:#111827;font-size:14px;font-weight:600;text-align:right;">${esc(v)}</td>
      </tr>`
    )
    .join('');

  const body = `
  <div style="font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#ffffff;color:#111827;max-width:560px;margin:0 auto;padding:24px;">
    <div style="border-bottom:3px solid ${BRAND_GREEN};padding-bottom:16px;margin-bottom:24px;">
      <div style="font-size:22px;font-weight:800;color:${BRAND_GREEN};">iTutor</div>
      <div style="font-size:13px;color:#6b7280;margin-top:2px;">Payment receipt</div>
    </div>

    <p style="font-size:15px;line-height:1.6;margin:0 0 20px;">
      Hi ${esc(d.payerName)}, thanks for your payment. Your session is confirmed.
    </p>

    <table style="width:100%;border-collapse:collapse;margin-bottom:8px;">
      ${detailRows}
    </table>

    <table style="width:100%;border-collapse:collapse;border-top:1px solid #e5e7eb;margin-top:16px;">
      <tr>
        <td style="padding:10px 0 4px;color:#6b7280;font-size:14px;">Session price</td>
        <td style="padding:10px 0 4px;color:#111827;font-size:14px;text-align:right;">${fmtMoney(d.amount, d.currency)}</td>
      </tr>
      <tr>
        <td style="padding:4px 0;color:#6b7280;font-size:14px;">Processing fee</td>
        <td style="padding:4px 0;color:#111827;font-size:14px;text-align:right;">${fmtMoney(d.processingFee, d.currency)}</td>
      </tr>
      <tr>
        <td style="padding:12px 0 0;border-top:1px solid #e5e7eb;font-size:17px;font-weight:800;">Total charged</td>
        <td style="padding:12px 0 0;border-top:1px solid #e5e7eb;font-size:17px;font-weight:800;text-align:right;color:${BRAND_GREEN};">${fmtMoney(d.total, d.currency)}</td>
      </tr>
    </table>

    ${
      appUrl && !forEmail
        ? `<div style="margin-top:28px;">
             <a href="${esc(appUrl)}/student/bookings"
                style="display:inline-block;background:${BRAND_GREEN};color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700;font-size:14px;">
               View my bookings
             </a>
           </div>`
        : ''
    }

    <p style="font-size:12px;color:#9ca3af;line-height:1.6;margin:28px 0 0;border-top:1px solid #e5e7eb;padding-top:16px;">
      Keep this receipt for your records. Quote the transaction ID above in any
      billing query. Payments are processed securely by Stripe.${forEmail ? '' : '<br />iTutor · Trinidad &amp; Tobago'}
    </p>
  </div>`;

  if (!forPrint) return body;

  return `<!doctype html>
<html><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>iTutor receipt ${esc(d.transactionId)}</title>
<style>
  @media print {
    .no-print { display: none !important; }
    @page { margin: 16mm; }
  }
  body { margin: 0; background: #f9fafb; }
</style>
</head><body>
  <div class="no-print" style="max-width:560px;margin:16px auto 0;padding:0 24px;font-family:system-ui,sans-serif;">
    <button onclick="window.print()"
      style="background:${BRAND_GREEN};color:#fff;border:0;padding:10px 18px;border-radius:10px;font-weight:700;cursor:pointer;">
      Save as PDF / Print
    </button>
  </div>
  ${body}
  <script>
    // Auto-open the print dialog when opened via the download button
    // (?print=1). Without the flag the page is just viewable.
    if (new URLSearchParams(location.search).get('print') === '1') {
      window.addEventListener('load', function () { setTimeout(function(){ window.print(); }, 350); });
    }
  </script>
</body></html>`;
}

// =====================================================
// EMAIL WRAPPERS
// =====================================================
// The four functions above return HTML FRAGMENTS (and, for renderReceiptHtml
// with forPrint, a standalone print document). These put a fragment inside the
// platform's email chrome — see lib/email/design.
//
// WHY THE FRAGMENT IS NOT REBUILT AS BLOCKS. This module is the single source of
// truth for receipt content and is shared with GET
// /api/payments/stripe/[paymentId]/receipt, the print-to-PDF path. Expressing
// the same figures twice — once as blocks for email, once as markup for print —
// is exactly the drift the module exists to prevent, and these are the numbers a
// customer keeps and quotes in a dispute. So the fragment stays one thing, and
// `forEmail` only suppresses the two parts the email shell provides better: the
// inline button, and the "iTutor · Trinidad & Tobago" sign-off that predates the
// current company name.

import { renderEmail, type RenderedEmail } from '@/lib/email/design';

/** The payer's session receipt. */
export function receiptEmail(d: ReceiptData, opts: { appUrl?: string } = {}): RenderedEmail {
  return renderEmail({
    family: 'payment-receipt',
    subject: `Your iTutor receipt — ${d.subject}`,
    preheader: `${fmtMoney(d.total, d.currency)} paid. Keep this for your records.`,
    heading: 'Thanks for your payment',
    intro: 'Your payment was successful. Keep this email for your records.',
    blocks: [{ kind: 'html', html: renderReceiptHtml(d, { ...opts, forEmail: true }) }],
    cta: opts.appUrl
      ? { label: 'View my bookings', href: `${opts.appUrl}/student/bookings` }
      : undefined,
  });
}

/** The tutor's "you have been booked" notice for the same payment. */
export function tutorBookingEmail(d: ReceiptData, opts: { appUrl?: string } = {}): RenderedEmail {
  return renderEmail({
    family: 'booking-confirmation',
    subject: `New booking: ${d.subject} with ${d.studentName}`,
    heading: 'You have a new booking',
    intro: `${d.studentName} has booked ${d.subject}.`,
    eyebrow: 'Booking confirmed',
    blocks: [{ kind: 'html', html: renderTutorBookingHtml(d, { ...opts, forEmail: true }) }],
    cta: opts.appUrl ? { label: 'View my sessions', href: `${opts.appUrl}/tutor/sessions` } : undefined,
  });
}

/** The payer's subscription receipt. */
export function subscriptionReceiptEmail(
  d: SubscriptionReceiptData,
  opts: { appUrl?: string } = {}
): RenderedEmail {
  return renderEmail({
    family: 'payment-receipt',
    subject: `Your iTutor receipt — ${d.className}`,
    heading: 'Thanks for your payment',
    intro: 'Your payment was successful. Keep this email for your records.',
    blocks: [{ kind: 'html', html: renderSubscriptionReceiptHtml(d, { ...opts, forEmail: true }) }],
    cta: opts.appUrl
      ? { label: 'Manage my subscriptions', href: `${opts.appUrl}/student/subscriptions` }
      : undefined,
  });
}

/** The tutor's "a student joined your class" notice. */
export function tutorNewMemberEmail(
  d: SubscriptionReceiptData,
  opts: { appUrl?: string } = {}
): RenderedEmail {
  return renderEmail({
    family: 'booking-confirmation',
    subject: `${d.studentName} joined ${d.className}`,
    heading: 'A student joined your class',
    intro: `${d.studentName} is enrolled in ${d.className}.`,
    eyebrow: 'New member',
    blocks: [{ kind: 'html', html: renderTutorNewMemberHtml(d, { ...opts, forEmail: true }) }],
    cta: opts.appUrl
      ? { label: 'View class roster', href: `${opts.appUrl}/tutor/classes/${d.groupId}?tab=roster` }
      : undefined,
  });
}
