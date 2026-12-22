// Stripe -> Finance (new) sync. Server only. TEST MODE ONLY.
//
// Used by both the "Sync with Stripe" button and the Stripe webhook, so the
// two always agree. Safe to run any number of times:
//   - fin_subscriptions is upserted on stripe_subscription_id;
//   - fin_payment_lines is inserted with ON CONFLICT (stripe_invoice_id) DO
//     NOTHING, so a paid invoice becomes exactly one line, ever.
//
// Skipped on purpose:
//   - subscriptions that never started: status incomplete / incomplete_expired
//     (an abandoned or expired checkout);
//   - invoices that are not paid, are not for a subscription, or are zero-value;
//   - anything from live mode, or when STRIPE_SECRET_KEY is a live key.

import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getStripeClient } from '@/lib/payments/stripeClient';
import { invoicePaymentRefs } from '@/lib/credits/stripeLookup';
import { loadCommissionContext } from './commissionStore';
import { type CommissionContext, resolveRate, toTtDate } from './commission';
import { roundTtd, splitByRate } from './money';
import { loadRules } from './rulesStore';
import { recordRefundsForCharge, recordStripeRefund } from './stripeRefunds';
import type { PayoutRules } from './refunds';

/**
 * Coupon discounts on an invoice that the tutor carries, in TTD. Company-
 * funded credit coupons (metadata kind 'itutor_credits') are never the
 * tutor's: credits are paid by iTutor.
 */
export function sumTutorDiscountCents(
  amounts: { amount: number; discount: unknown }[] | null | undefined
): number {
  let cents = 0;
  for (const t of amounts ?? []) {
    if (!t?.amount) continue;
    const d = t.discount as any;
    const coupon = d && typeof d === 'object' ? d.source?.coupon ?? d.coupon : null;
    const kind = coupon && typeof coupon === 'object' ? coupon.metadata?.kind : undefined;
    if (kind === 'itutor_credits') continue;
    cents += t.amount;
  }
  return cents;
}

async function tutorCarriedDiscountTtd(stripe: Stripe, invoice: Stripe.Invoice): Promise<number> {
  const amounts = (invoice as any).total_discount_amounts as { amount: number }[] | undefined;
  if (!amounts?.some((a) => a.amount > 0) || !invoice.id) return 0;
  const full = await stripe.invoices.retrieve(invoice.id, {
    expand: ['total_discount_amounts.discount.source.coupon'],
  });
  return roundTtd(sumTutorDiscountCents((full as any).total_discount_amounts) / 100);
}

type Admin = SupabaseClient<any, 'public', any>;

export const PAYOUT_DELAY_DAYS = 14;
const SKIPPED_SUB_STATUSES = new Set(['incomplete', 'incomplete_expired']);

// ---------------------------------------------------------------------
// Test-mode guard
// ---------------------------------------------------------------------

export function isStripeTestKey(key: string | undefined | null): boolean {
  return !!key && (key.startsWith('sk_test_') || key.startsWith('rk_test_'));
}

export class LiveModeRefusedError extends Error {
  constructor() {
    super('Finance (new) only works with a Stripe TEST key (sk_test_…). Refusing to run against live Stripe.');
  }
}

export function assertStripeTestMode(): void {
  if (!isStripeTestKey(process.env.STRIPE_SECRET_KEY)) throw new LiveModeRefusedError();
}

// ---------------------------------------------------------------------
// Pure helpers (unit-tested)
// ---------------------------------------------------------------------

export function shouldSkipSubscription(status: string): boolean {
  return SKIPPED_SUB_STATUSES.has(status);
}

/** Due date: 14 days after the student paid, as a Trinidad calendar date. */
export function dueDateFor(paidAtIso: string, days: number = PAYOUT_DELAY_DAYS): string {
  const d = new Date(`${toTtDate(paidAtIso)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * USD figures for a line, from the USD amount Stripe actually settled the
 * charge at. The class-price share uses the same settled amount (class price
 * over what the student paid), so no fixed or home-made rate is ever used.
 * No settled USD → every USD figure is null ("USD amount missing").
 */
export function usdFigures(a: {
  studentPaidTtd: number | null;
  classPriceTtd: number | null;
  ratePercent: number;
  settledUsd: number | null;
}) {
  if (a.settledUsd == null || !a.studentPaidTtd || a.classPriceTtd == null) {
    return { student_paid_usd: a.settledUsd ?? null, class_price_usd: null, commission_usd: null, tutor_amount_usd: null };
  }
  const classUsd = roundTtd((a.settledUsd * a.classPriceTtd) / a.studentPaidTtd);
  const split = splitByRate(classUsd, a.ratePercent);
  return {
    student_paid_usd: roundTtd(a.settledUsd),
    class_price_usd: classUsd,
    commission_usd: split.commission,
    tutor_amount_usd: split.tutorAmount,
  };
}

/** Gross and net USD of the invoice's charge, when Stripe settled it in USD. */
export async function settledUsdForInvoice(stripe: Stripe, invoiceId: string): Promise<{ amount: number; net: number } | null> {
  try {
    const refs = await invoicePaymentRefs(stripe, invoiceId);
    if (!refs.chargeId) return null;
    const charge = await stripe.charges.retrieve(refs.chargeId, { expand: ['balance_transaction'] });
    const txn = charge.balance_transaction;
    if (!txn || typeof txn === 'string' || String(txn.currency).toLowerCase() !== 'usd') return null;
    return { amount: roundTtd(txn.amount / 100), net: roundTtd(txn.net / 100) };
  } catch {
    return null;
  }
}

export async function tutorPayoutCurrency(admin: Admin, tutorId: string): Promise<'TTD' | 'USD'> {
  const { data } = await admin.from('fin_tutor_settings').select('payout_currency').eq('tutor_id', tutorId).maybeSingle();
  return (data as any)?.payout_currency === 'USD' ? 'USD' : 'TTD';
}

export function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const anyInv = invoice as any;
  const legacy = typeof anyInv.subscription === 'string' ? anyInv.subscription : anyInv.subscription?.id;
  const details = anyInv.parent?.subscription_details;
  const nested = typeof details?.subscription === 'string' ? details.subscription : details?.subscription?.id;
  return legacy ?? nested ?? null;
}

export function invoiceSubscriptionMetadata(invoice: Stripe.Invoice): Record<string, string> {
  const anyInv = invoice as any;
  return (anyInv.parent?.subscription_details?.metadata ?? anyInv.subscription_details?.metadata ?? {}) as Record<
    string,
    string
  >;
}

/** The Price on the invoice's first subscription line, as an id or object. */
export function invoicePriceRef(invoice: Stripe.Invoice): string | Stripe.Price | null {
  const lines = ((invoice as any).lines?.data ?? []) as any[];
  for (const line of lines) {
    const p = line.pricing?.price_details?.price ?? line.price ?? null;
    if (p) return p;
  }
  return null;
}

export function invoicePaidAtIso(invoice: Stripe.Invoice): string | null {
  const ts = (invoice as any).status_transitions?.paid_at ?? null;
  return ts ? new Date(ts * 1000).toISOString() : null;
}

export function parseBaseAmount(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? roundTtd(n) : null;
}

export type LineDraft = {
  stripe_invoice_id: string;
  stripe_subscription_id: string;
  paid_at: string;
  student_paid_ttd: number;
  class_price_ttd: number;
  class_price_source: 'price_metadata' | 'subscription_metadata' | 'amount_paid';
  commission_rate_percent: number;
  commission_ttd: number;
  tutor_amount_ttd: number;
  due_date: string;
};

/**
 * Turns a paid invoice into what the tutor is owed. The tutor gets the FULL
 * class price (price metadata base_amount_ttd) minus the commission rate in
 * effect on the day the student paid — not the fee-inclusive or discounted
 * amount the student was charged.
 */
export function buildLineDraft(args: {
  invoiceId: string;
  subscriptionId: string;
  paidAtIso: string;
  amountPaidCents: number;
  priceBase: number | null;
  subscriptionBase: number | null;
  tutorId: string | null;
  ctx: CommissionContext;
  /**
   * Student discount the TUTOR carries (payout rule "tutor carries the
   * discount"). 0 when iTutor carries it, the default: the tutor still gets
   * the full class price. Company-funded credits are never included.
   */
  tutorDiscountTtd?: number;
}): LineDraft {
  const studentPaid = roundTtd((args.amountPaidCents ?? 0) / 100);
  let classPrice: number;
  let source: LineDraft['class_price_source'];
  if (args.priceBase != null) {
    classPrice = args.priceBase;
    source = 'price_metadata';
  } else if (args.subscriptionBase != null) {
    classPrice = args.subscriptionBase;
    source = 'subscription_metadata';
  } else {
    classPrice = studentPaid;
    source = 'amount_paid';
  }
  if (args.tutorDiscountTtd && args.tutorDiscountTtd > 0 && source !== 'amount_paid') {
    classPrice = roundTtd(Math.max(0, classPrice - args.tutorDiscountTtd));
  }
  const { rate } = resolveRate(args.ctx, args.tutorId, toTtDate(args.paidAtIso));
  const split = splitByRate(classPrice, rate);
  return {
    stripe_invoice_id: args.invoiceId,
    stripe_subscription_id: args.subscriptionId,
    paid_at: args.paidAtIso,
    student_paid_ttd: studentPaid,
    class_price_ttd: classPrice,
    class_price_source: source,
    commission_rate_percent: rate,
    commission_ttd: split.commission,
    tutor_amount_ttd: split.tutorAmount,
    due_date: dueDateFor(args.paidAtIso),
  };
}

// ---------------------------------------------------------------------
// People and classes
// ---------------------------------------------------------------------

function teamEmailDomains(): string[] {
  return (process.env.FINANCE_TEAM_EMAIL_DOMAINS ?? 'myitutor.com')
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);
}

export function isTeamOrTestProfile(p: {
  email?: string | null;
  role?: string | null;
  is_reviewer?: boolean | null;
  is_dev_account?: boolean | null;
} | null): boolean {
  if (!p) return false;
  if (p.is_dev_account) return true;
  if (p.is_reviewer) return true;
  if (p.role && ['admin', 'reviewer', 'marketing'].includes(p.role)) return true;
  const domain = (p.email ?? '').toLowerCase().split('@')[1];
  return !!domain && teamEmailDomains().includes(domain);
}

type Resolved = {
  studentId: string | null;
  tutorId: string | null;
  groupId: string | null;
  className: string | null;
  isTeamOrTest: boolean;
};

async function resolvePeople(
  admin: Admin,
  subscriptionId: string,
  meta: Record<string, string>
): Promise<Resolved> {
  let studentId = meta.student_id || null;
  let groupId = meta.group_id || null;
  let tutorId = meta.tutor_id || null;

  if (!studentId || !groupId) {
    const { data: enr } = await admin
      .from('group_enrollments')
      .select('student_id, group_id')
      .eq('stripe_subscription_id', subscriptionId)
      .maybeSingle();
    studentId = studentId || (enr as any)?.student_id || null;
    groupId = groupId || (enr as any)?.group_id || null;
  }

  let className: string | null = null;
  if (groupId) {
    const { data: g } = await admin.from('groups').select('name, tutor_id').eq('id', groupId).maybeSingle();
    className = (g as any)?.name ?? null;
    tutorId = tutorId || (g as any)?.tutor_id || null;
  }

  let isTeamOrTest = false;
  if (studentId) {
    const { data: p } = await admin
      .from('profiles')
      .select('email, role, is_reviewer, is_dev_account')
      .eq('id', studentId)
      .maybeSingle();
    isTeamOrTest = isTeamOrTestProfile(p as any);
  }

  return { studentId, tutorId, groupId, className, isTeamOrTest };
}

// ---------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------

function tsToIso(ts: number | null | undefined): string | null {
  return ts ? new Date(ts * 1000).toISOString() : null;
}

async function refreshLastBilled(admin: Admin, subscriptionId: string) {
  const { data } = await admin
    .from('fin_payment_lines')
    .select('paid_at')
    .eq('stripe_subscription_id', subscriptionId)
    .order('paid_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (data) {
    await admin
      .from('fin_subscriptions')
      .update({ last_billed_at: (data as any).paid_at })
      .eq('stripe_subscription_id', subscriptionId);
  }
}

export type SubSyncResult = 'upserted' | 'skipped_incomplete' | 'skipped_live';

export async function syncSubscription(admin: Admin, sub: Stripe.Subscription): Promise<SubSyncResult> {
  if (sub.livemode) return 'skipped_live';
  if (shouldSkipSubscription(sub.status)) return 'skipped_incomplete';

  const meta = (sub.metadata ?? {}) as Record<string, string>;
  const item = sub.items?.data?.[0] as any;
  const price = (item?.price ?? null) as Stripe.Price | null;
  const quantity = Number(item?.quantity ?? 1) || 1;

  const recurringCents = Number(meta.recurring_total_cents);
  const studentPaysCents = Number.isFinite(recurringCents) && recurringCents > 0
    ? recurringCents
    : (price?.unit_amount ?? 0) * quantity;

  const classPrice =
    parseBaseAmount(price?.metadata?.base_amount_ttd) ?? parseBaseAmount(meta.base_amount_ttd);

  // In the pinned API version the period lives on the item.
  const periodEnd = item?.current_period_end ?? (sub as any).current_period_end ?? null;
  const ended = sub.status === 'canceled';

  const people = await resolvePeople(admin, sub.id, meta);

  const { error } = await admin.from('fin_subscriptions').upsert(
    {
      stripe_subscription_id: sub.id,
      stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id ?? null,
      stripe_price_id: price?.id ?? null,
      student_id: people.studentId,
      tutor_id: people.tutorId,
      group_id: people.groupId,
      class_name: people.className ?? (price as any)?.nickname ?? sub.description ?? null,
      student_pays_ttd: roundTtd(studentPaysCents / 100),
      class_price_ttd: classPrice,
      status: sub.status,
      subscribed_at: tsToIso(sub.start_date ?? sub.created),
      current_period_end: ended ? null : tsToIso(periodEnd),
      cancel_at_period_end: !!sub.cancel_at_period_end,
      cancel_at: tsToIso(sub.cancel_at),
      canceled_at: tsToIso(sub.canceled_at),
      ended_at: tsToIso(sub.ended_at),
      is_team_or_test: people.isTeamOrTest,
      livemode: false,
      metadata: meta,
      synced_at: new Date().toISOString(),
    },
    { onConflict: 'stripe_subscription_id' }
  );
  if (error) throw new Error(`fin_subscriptions upsert failed for ${sub.id}: ${error.message}`);

  await refreshLastBilled(admin, sub.id);
  return 'upserted';
}

// ---------------------------------------------------------------------
// Invoices -> payment lines
// ---------------------------------------------------------------------

export type InvoiceSyncResult =
  | 'created'
  | 'exists'
  | 'skipped_not_paid'
  | 'skipped_not_subscription'
  | 'skipped_zero'
  | 'skipped_incomplete'
  | 'skipped_live';

export async function syncPaidInvoice(
  admin: Admin,
  invoice: Stripe.Invoice,
  opts: { ctx?: CommissionContext; priceCache?: Map<string, Stripe.Price | null>; rules?: PayoutRules } = {}
): Promise<InvoiceSyncResult> {
  if (invoice.livemode) return 'skipped_live';
  if (invoice.status !== 'paid') return 'skipped_not_paid';
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (!subscriptionId) return 'skipped_not_subscription';
  if ((invoice.subtotal ?? 0) <= 0) return 'skipped_zero';
  const paidAt = invoicePaidAtIso(invoice);
  if (!paidAt || !invoice.id) return 'skipped_not_paid';

  // Already a line? Done — nothing about an existing line changes here.
  const { data: existing } = await admin
    .from('fin_payment_lines')
    .select('id')
    .eq('stripe_invoice_id', invoice.id)
    .maybeSingle();
  if (existing) return 'exists';

  const stripe = getStripeClient();

  // Make sure the subscription row exists (the invoice can arrive first).
  let { data: subRow } = await admin
    .from('fin_subscriptions')
    .select('student_id, tutor_id, group_id, class_name, class_price_ttd')
    .eq('stripe_subscription_id', subscriptionId)
    .maybeSingle();
  if (!subRow) {
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    const r = await syncSubscription(admin, sub);
    if (r !== 'upserted') return r === 'skipped_live' ? 'skipped_live' : 'skipped_incomplete';
    ({ data: subRow } = await admin
      .from('fin_subscriptions')
      .select('student_id, tutor_id, group_id, class_name, class_price_ttd')
      .eq('stripe_subscription_id', subscriptionId)
      .maybeSingle());
  }

  // The Price actually billed on this invoice (it can differ from the
  // subscription's current Price if the class price changed since).
  let priceBase: number | null = null;
  const ref = invoicePriceRef(invoice);
  if (ref && typeof ref !== 'string') {
    priceBase = parseBaseAmount(ref.metadata?.base_amount_ttd);
  } else if (typeof ref === 'string') {
    const cache = opts.priceCache ?? new Map();
    if (!cache.has(ref)) {
      try {
        cache.set(ref, await stripe.prices.retrieve(ref));
      } catch {
        cache.set(ref, null);
      }
    }
    priceBase = parseBaseAmount(cache.get(ref)?.metadata?.base_amount_ttd);
  }

  const subBase =
    parseBaseAmount(invoiceSubscriptionMetadata(invoice).base_amount_ttd) ??
    parseBaseAmount((subRow as any)?.class_price_ttd);

  const ctx = opts.ctx ?? (await loadCommissionContext(admin));
  const rules = opts.rules ?? (await loadRules(admin));
  const tutorDiscountTtd =
    rules.discountCarrier === 'tutor' ? await tutorCarriedDiscountTtd(stripe, invoice) : 0;
  const draft = buildLineDraft({
    invoiceId: invoice.id,
    subscriptionId,
    paidAtIso: paidAt,
    amountPaidCents: invoice.amount_paid ?? 0,
    priceBase,
    subscriptionBase: subBase,
    tutorId: (subRow as any)?.tutor_id ?? null,
    ctx,
    tutorDiscountTtd,
  });

  // The live USD amount Stripe settled this charge at (never a fixed rate).
  const tutorId = (subRow as any)?.tutor_id ?? null;
  const settled = await settledUsdForInvoice(stripe, invoice.id);
  const usd = usdFigures({
    studentPaidTtd: draft.student_paid_ttd,
    classPriceTtd: draft.class_price_ttd,
    ratePercent: draft.commission_rate_percent,
    settledUsd: settled?.amount ?? null,
  });
  const currency = tutorId ? await tutorPayoutCurrency(admin, tutorId) : 'TTD';

  const { data: inserted, error } = await admin
    .from('fin_payment_lines')
    .upsert(
      {
        ...draft,
        ...usd,
        usd_net: settled?.net ?? null,
        usd_source: settled ? 'stripe_balance_transaction' : null,
        currency,
        paid_currency: 'TTD',
        source: 'stripe_invoice',
        student_id: (subRow as any)?.student_id ?? null,
        tutor_id: (subRow as any)?.tutor_id ?? null,
        group_id: (subRow as any)?.group_id ?? null,
        class_name: (subRow as any)?.class_name ?? null,
        livemode: false,
      },
      { onConflict: 'stripe_invoice_id', ignoreDuplicates: true }
    )
    .select('id');
  if (error) throw new Error(`fin_payment_lines insert failed for ${invoice.id}: ${error.message}`);

  await refreshLastBilled(admin, subscriptionId);
  return inserted && inserted.length > 0 ? 'created' : 'exists';
}

// ---------------------------------------------------------------------
// Invoice mirror (every status) for the Payments page
// ---------------------------------------------------------------------

/** Splits coupon discounts into company-funded credits and other coupons. */
export function splitDiscountCents(amounts: { amount: number; discount: unknown }[] | null | undefined) {
  let credits = 0;
  let other = 0;
  for (const t of amounts ?? []) {
    if (!t?.amount) continue;
    const d = t.discount as any;
    const coupon = d && typeof d === 'object' ? d.source?.coupon ?? d.coupon : null;
    const kind = coupon && typeof coupon === 'object' ? coupon.metadata?.kind : undefined;
    if (kind === 'itutor_credits') credits += t.amount;
    else other += t.amount;
  }
  return { credits, other };
}

export async function syncInvoiceRecord(admin: Admin, invoice: Stripe.Invoice): Promise<'upserted' | 'skipped'> {
  if (invoice.livemode || !invoice.id) return 'skipped';
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (!subscriptionId) return 'skipped';

  let credits = 0;
  let discount = 0;
  const amounts = (invoice as any).total_discount_amounts as { amount: number }[] | undefined;
  if (amounts?.some((a) => a.amount > 0)) {
    try {
      const full = await getStripeClient().invoices.retrieve(invoice.id, {
        expand: ['total_discount_amounts.discount.source.coupon'],
      });
      const split = splitDiscountCents((full as any).total_discount_amounts);
      credits = split.credits;
      discount = split.other;
    } catch {
      discount = amounts.reduce((s, a) => s + (a.amount ?? 0), 0);
    }
  }

  const { data: sub } = await admin
    .from('fin_subscriptions')
    .select('student_id, tutor_id, class_name, is_team_or_test')
    .eq('stripe_subscription_id', subscriptionId)
    .maybeSingle();
  const meta = invoiceSubscriptionMetadata(invoice);
  const attempted = Boolean((invoice as any).attempted);
  const failed = invoice.status === 'uncollectible' || (invoice.status === 'open' && attempted && (invoice.attempt_count ?? 0) > 0);

  const { error } = await admin.from('fin_invoices').upsert(
    {
      stripe_invoice_id: invoice.id,
      stripe_subscription_id: subscriptionId,
      stripe_customer_id: typeof invoice.customer === 'string' ? invoice.customer : (invoice.customer as any)?.id ?? null,
      student_id: (sub as any)?.student_id ?? (meta.student_id || null),
      tutor_id: (sub as any)?.tutor_id ?? (meta.tutor_id || null),
      class_name: (sub as any)?.class_name ?? null,
      currency: String(invoice.currency ?? 'ttd').toUpperCase(),
      amount_due: roundTtd((invoice.amount_due ?? 0) / 100),
      amount_paid: roundTtd((invoice.amount_paid ?? 0) / 100),
      discount_total: roundTtd(discount / 100),
      credits_total: roundTtd(credits / 100),
      stripe_status: invoice.status ?? 'draft',
      payment_failed: failed,
      attempt_count: invoice.attempt_count ?? 0,
      hosted_invoice_url: invoice.hosted_invoice_url ?? null,
      billing_reason: invoice.billing_reason ?? null,
      created_at_stripe: invoice.created ? new Date(invoice.created * 1000).toISOString() : null,
      paid_at: invoicePaidAtIso(invoice),
      is_team_or_test: !!(sub as any)?.is_team_or_test,
      livemode: false,
      synced_at: new Date().toISOString(),
    },
    { onConflict: 'stripe_invoice_id' }
  );
  if (error) throw new Error(`fin_invoices upsert failed for ${invoice.id}: ${error.message}`);
  return 'upserted';
}

// ---------------------------------------------------------------------
// Full sync (button)
// ---------------------------------------------------------------------

export type FullSyncSummary = {
  subscriptions: { upserted: number; skippedIncomplete: number };
  invoices: { created: number; alreadyThere: number; skipped: number };
  /** Refunds made directly in Stripe, newly recorded / status changed. */
  stripeRefunds: { recorded: number; updated: number };
};

export async function runFullStripeSync(admin: Admin): Promise<FullSyncSummary> {
  assertStripeTestMode();
  const stripe = getStripeClient();
  const summary: FullSyncSummary = {
    subscriptions: { upserted: 0, skippedIncomplete: 0 },
    invoices: { created: 0, alreadyThere: 0, skipped: 0 },
    stripeRefunds: { recorded: 0, updated: 0 },
  };

  for await (const sub of stripe.subscriptions.list({ status: 'all', limit: 100 })) {
    const r = await syncSubscription(admin, sub);
    if (r === 'upserted') summary.subscriptions.upserted += 1;
    else summary.subscriptions.skippedIncomplete += 1;
  }

  const ctx = await loadCommissionContext(admin);
  const rules = await loadRules(admin);
  const priceCache = new Map<string, Stripe.Price | null>();
  // Every subscription invoice, any status, for the Payments page; paid ones
  // also become payment lines.
  for await (const inv of stripe.invoices.list({ limit: 100 })) {
    await syncInvoiceRecord(admin, inv).catch((err) => console.error('[finance] invoice mirror failed', inv.id, err));
    if (inv.status !== 'paid') continue;
    const r = await syncPaidInvoice(admin, inv, { ctx, priceCache, rules });
    if (r === 'created') summary.invoices.created += 1;
    else if (r === 'exists') summary.invoices.alreadyThere += 1;
    else summary.invoices.skipped += 1;
  }

  // Refunds made directly in Stripe (ours are recognised and skipped).
  for await (const refund of stripe.refunds.list({ limit: 100 })) {
    try {
      const r = await recordStripeRefund(admin, refund);
      if (r === 'recorded') summary.stripeRefunds.recorded += 1;
      else if (r === 'updated') summary.stripeRefunds.updated += 1;
    } catch (err) {
      console.error('[finance] Stripe refund mirror failed', refund.id, err);
    }
  }

  return summary;
}

// ---------------------------------------------------------------------
// Webhook mirror
// ---------------------------------------------------------------------

/**
 * Called from the Stripe webhook for every verified event. Never throws:
 * the finance mirror must not change how the existing webhook responds.
 * Anything missed here is picked up by the "Sync with Stripe" button.
 */
export async function mirrorStripeEventToFinance(admin: Admin, event: Stripe.Event): Promise<void> {
  try {
    if (event.livemode || !isStripeTestKey(process.env.STRIPE_SECRET_KEY)) return;
    switch (event.type) {
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
      case 'customer.subscription.paused':
      case 'customer.subscription.resumed':
        await syncSubscription(admin, event.data.object as Stripe.Subscription);
        return;
      case 'invoice.paid':
        await syncInvoiceRecord(admin, event.data.object as Stripe.Invoice);
        await syncPaidInvoice(admin, event.data.object as Stripe.Invoice);
        return;
      case 'invoice.payment_failed':
      case 'invoice.finalized':
      case 'invoice.voided':
      case 'invoice.marked_uncollectible':
      case 'invoice.updated':
        await syncInvoiceRecord(admin, event.data.object as Stripe.Invoice);
        return;
      case 'refund.created':
      case 'refund.updated':
        await recordStripeRefund(admin, event.data.object as Stripe.Refund);
        return;
      case 'charge.refunded':
        await recordRefundsForCharge(admin, (event.data.object as Stripe.Charge).id);
        return;
      default:
        // checkout.session.expired and friends: nothing to record.
        return;
    }
  } catch (err) {
    console.error('[finance] webhook mirror failed (non-fatal):', event.id, event.type, err);
  }
}
