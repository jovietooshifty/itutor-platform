// GET /api/cron/expire-abandoned-checkouts — daily (vercel.json).
//
// An unfinished checkout ("Payment not finished" on Billing) left for more
// than 72 hours is abandoned (owner, 13 Dec 2026). This retires it so it stops
// sitting on the family's Billing page:
//
//   group_enrollments     PENDING_PAYMENT -> CANCELLED, removal_reason
//                         'checkout_abandoned' (the value creditMonthCheckout
//                         already writes for the same thing)
//   subscription_payments PENDING -> 'expired', through expireSubscriptionPayment,
//                         which also hands back any credits held for it
//
// Both statuses are existing CHECK values (group_enrollments_status_check,
// migration 204; subscription_payments status, migration 159). Nothing is
// deleted: the rows stay as the record of the attempt.
//
// Why another sweep: process-subscriptions Task 2 already expires PENDING_PAYMENT
// rows, but skips billing_provider 'stripe', so a card checkout that was opened
// and closed stayed PENDING_PAYMENT for ever.
//
// Deliberately NOT done here:
//   * no Stripe calls. An incomplete Stripe subscription expires on Stripe's
//     side after 23 hours, long before this runs.
//   * group_members is not touched. A tutor's approval (paid classes: approval
//     is permission to pay) lives there and must survive an abandoned payment.
//   * SECURED_PENDING_PAYMENT holds: secure-spot-transitions releases those.
//   * an enrolment that has a PAID payment is skipped: that is a stuck
//     activation for an admin, not an abandoned checkout.
//
// Protected by CRON_SECRET (Bearer). ?dry_run=true reads and reports only.
// Idempotent: every write is guarded on the status it changes.

import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { expireSubscriptionPayment } from '@/lib/services/subscriptionPayments';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

const ABANDONED_MS = 72 * 60 * 60 * 1000;
const BATCH = 500;

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const dryRun = request.nextUrl.searchParams.get('dry_run') === 'true';
  const admin = getServiceClient();
  const now = new Date();
  const cutoffIso = new Date(now.getTime() - ABANDONED_MS).toISOString();

  // pending_payment_expires_at is the checkout's start + 30 minutes, moved on
  // every retry, so "it expired more than 72 hours ago" is "nobody has touched
  // this checkout for 72 hours". Rows without one fall back to updated_at.
  const { data: rows, error } = await admin
    .from('group_enrollments')
    .select('id, group_id, student_id, billing_provider, pending_payment_expires_at, updated_at')
    .eq('status', 'PENDING_PAYMENT')
    .or(`pending_payment_expires_at.lt.${cutoffIso},and(pending_payment_expires_at.is.null,updated_at.lt.${cutoffIso})`)
    .order('pending_payment_expires_at', { ascending: true, nullsFirst: true })
    .limit(BATCH);

  if (error) {
    console.error('[cron/expire-abandoned-checkouts] read failed:', error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const candidates = (rows ?? []).filter((r: any) => {
    // A retry that refreshed updated_at but not the window is still alive.
    const touched = r.updated_at ? Date.parse(r.updated_at) : NaN;
    return !(Number.isFinite(touched) && touched > now.getTime() - ABANDONED_MS);
  });

  const report = {
    dry_run: dryRun,
    cutoff: cutoffIso,
    candidates: candidates.length,
    expired: 0,
    payments_expired: 0,
    skipped_paid: 0,
    failed: 0,
  };

  for (const e of candidates as Array<{ id: string; group_id: string; student_id: string; billing_provider: string | null }>) {
    try {
      const { data: payments } = await admin
        .from('subscription_payments')
        .select('id, status')
        .eq('enrollment_id', e.id)
        .in('status', ['PENDING', 'PAID']);

      if ((payments ?? []).some((p: any) => p.status === 'PAID')) {
        report.skipped_paid++;
        continue;
      }
      if (dryRun) {
        report.expired++;
        report.payments_expired += (payments ?? []).length;
        continue;
      }

      // The payment rows first, so any credits held for them go back even if
      // the enrolment update below fails (tomorrow's run retries it).
      for (const p of payments ?? []) {
        try {
          await expireSubscriptionPayment(admin as any, (p as any).id);
          report.payments_expired++;
        } catch (err) {
          console.warn(`[cron/expire-abandoned-checkouts] could not expire payment ${(p as any).id}:`, err);
        }
      }

      const { error: updErr } = await admin
        .from('group_enrollments')
        .update({ status: 'CANCELLED', removal_reason: 'checkout_abandoned', updated_at: now.toISOString() })
        .eq('id', e.id)
        .eq('status', 'PENDING_PAYMENT');
      if (updErr) throw updErr;
      report.expired++;
    } catch (err) {
      report.failed++;
      console.error(`[cron/expire-abandoned-checkouts] enrolment ${e.id} failed:`, err);
    }
  }

  // A run where every row failed is a failure the cron log should show.
  const status = report.failed > 0 && report.expired === 0 && candidates.length > 0 ? 500 : 200;
  return NextResponse.json(report, { status });
}
