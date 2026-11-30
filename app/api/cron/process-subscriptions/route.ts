// GET /api/cron/process-subscriptions
// Protected by CRON_SECRET. Runs daily at 8 AM Trinidad (UTC-4 = 12:00 UTC).
//
// Task order matters — finalize cancellations first so they're excluded
// from all downstream grace/suspension tasks.
//
//  1. Finalize period-end cancellations
//  2. Expire PENDING_PAYMENT seat reservations (initial subscriptions only)
//  2b. Expire abandoned renewal/reactivation payment rows
//  3. Expire waitlist offers
//  4. Send payment reminders (only when within grace window of due date)
//  5. Enter grace period (overdue)
//  6. Suspend (grace period elapsed)
//  7. Complete one-month credit purchases whose month is over
//  9. Complete crash courses whose end date has passed
//
// Tasks 1 and 4–6 also skip billing_provider 'one_time' (migration 285): a
// crash course is paid once, so there is nothing to renew, remind about,
// grace or suspend — only Task 9, which ends it when the course does.
//
// Tasks 4–6 skip billing_provider 'credits' (migration 268): a month bought
// with credits never renews, so there is nothing to remind about, no grace
// and no suspension — only Task 7, which ends it on time.
//
// ?dry_run=true  →  reads DB, returns what WOULD happen, makes zero writes.

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { promoteNextFromWaitlist } from '@/lib/services/waitlistService';
import { sendEmail } from '@/lib/services/emailService';
import { renderEmail } from '@/lib/email/design';
import { expireSubscriptionPayment } from '@/lib/services/subscriptionPayments';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

function getAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

export async function GET(req: NextRequest) {
  const secret = req.headers.get('authorization')?.replace('Bearer ', '');
  if (secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const dryRun = req.nextUrl.searchParams.get('dry_run') === 'true';
  const admin = getAdmin();
  const now = new Date();
  const nowIso = now.toISOString();

  const results: Record<string, unknown> = { dry_run: dryRun };

  // ─── TASK 1: Finalize period-end cancellations ────────────────────
  try {
    const { data: toCancel } = await admin
      .from('group_enrollments')
      .select('id, group_id, student_id')
      .eq('enrollment_type', 'SUBSCRIPTION')
      // Stripe owns the cycle for these — it charges, retries and duns them
      // itself. Running our reminders/grace/suspension against them too would
      // suspend a student while Stripe is still successfully retrying.
      .neq('billing_provider', 'stripe')
      // A crash course someone left still ends with the course (Task 9).
      .neq('billing_provider', 'one_time')
      .eq('cancel_at_period_end', true)
      .neq('status', 'CANCELLED')
      .lt('current_period_end', nowIso);

    if (dryRun) {
      results.task1_cancellations = {
        would_process: (toCancel ?? []).length,
        rows: (toCancel ?? []).map((e) => ({ enrollment_id: e.id, group_id: e.group_id })),
      };
    } else {
      let cancelled = 0;
      const cancelGroupIds = new Set<string>();

      for (const e of toCancel ?? []) {
        await admin
          .from('group_enrollments')
          .update({ status: 'CANCELLED', payment_status: 'PAID' })
          .eq('id', e.id);

        await admin
          .from('group_members')
          .update({ status: 'removed' })
          .eq('group_id', e.group_id)
          .eq('user_id', e.student_id)
          .neq('status', 'removed');

        const { data: group } = await admin.from('groups').select('name, tutor_id').eq('id', e.group_id).single();
        const notifications: any[] = [{
          user_id: e.student_id,
          type: 'subscription_cancellation_finalized',
          title: 'Subscription ended',
          message: `Your subscription to "${group?.name}" has ended.`,
          link: `/student/subscriptions`,
          group_id: e.group_id,
        }];
        if (group?.tutor_id) {
          notifications.push({
            user_id: group.tutor_id,
            type: 'subscription_cancellation_finalized',
            title: 'Student subscription ended',
            message: `A student's subscription to "${group?.name}" has ended.`,
            link: `/tutor/classes/${e.group_id}`,
            group_id: e.group_id,
          });
        }
        await admin.from('notifications').insert(notifications);

        cancelGroupIds.add(e.group_id);
        cancelled++;
      }

      for (const gid of cancelGroupIds) {
        await promoteNextFromWaitlist(admin as any, gid);
      }

      results.task1_cancellations = { processed: cancelled };
    }
  } catch (err) {
    console.error('[cron/process-subscriptions] Task 1 failed:', err);
    results.task1_cancellations = { error: String(err) };
  }

  // ─── TASK 2: Expire PENDING_PAYMENT seat reservations ────────────
  try {
    const { data: expired } = await admin
      .from('group_enrollments')
      .select('id, group_id, student_id')
      .eq('enrollment_type', 'SUBSCRIPTION')
      // Stripe owns the cycle for these — it charges, retries and duns them
      // itself. Running our reminders/grace/suspension against them too would
      // suspend a student while Stripe is still successfully retrying.
      .neq('billing_provider', 'stripe')
      .eq('status', 'PENDING_PAYMENT')
      .lt('pending_payment_expires_at', nowIso);

    if (dryRun) {
      results.task2_expired_pending = {
        would_process: (expired ?? []).length,
        rows: (expired ?? []).map((e) => ({ enrollment_id: e.id, group_id: e.group_id })),
      };
    } else {
      let expiredCount = 0;
      const expiredGroupIds = new Set<string>();

      for (const e of expired ?? []) {
        // THE PAYMENT ROW FIRST, AND THIS IS THE WHOLE POINT.
        //
        // Cancelling the enrolment used to be all this did, which left any
        // credits reserved for that checkout reserved for ever: nothing else
        // ever expires these payment rows, and expireSubscriptionPayment is
        // the only caller of releaseCredits on this path. A student who
        // opened a credit checkout and closed the tab watched their balance
        // drop to zero and stay there, with no payment taken and no way back
        // except starting another checkout for the same class — which
        // releases the stale reservation on the way in.
        //
        // Observed on production 2026-10-26 the first time anyone tried the
        // subsidy: TT$100 held against an abandoned TT$120 checkout.
        const { data: pendingPayments } = await admin
          .from('subscription_payments')
          .select('id')
          .eq('enrollment_id', e.id)
          .eq('status', 'PENDING');

        for (const p of pendingPayments ?? []) {
          try {
            await expireSubscriptionPayment(admin as any, p.id);
          } catch (err) {
            // Never let one stuck payment stop the sweep: the seat still has
            // to go back, and tomorrow's run will try this row again.
            console.warn(`[cron/process-subscriptions] Task 2 could not expire payment ${p.id}:`, err);
          }
        }

        await admin
          .from('group_enrollments')
          .update({ status: 'CANCELLED' })
          .eq('id', e.id);

        // Remove the student from group_members if they have no other active
        // enrollment for this group — checkout was abandoned, access must be revoked.
        const { data: otherActive } = await admin
          .from('group_enrollments')
          .select('id')
          .eq('group_id', e.group_id)
          .eq('student_id', e.student_id)
          .in('status', ['ACTIVE', 'GRACE', 'SUSPENDED'])
          .maybeSingle();

        if (!otherActive) {
          await admin
            .from('group_members')
            .update({ status: 'removed' })
            .eq('group_id', e.group_id)
            .eq('user_id', e.student_id)
            .in('status', ['approved', 'active']);
        }

        expiredGroupIds.add(e.group_id);
        expiredCount++;
      }

      for (const gid of expiredGroupIds) {
        const { data: activeOffer } = await admin
          .from('group_waitlist_entries')
          .select('id')
          .eq('group_id', gid)
          .eq('status', 'offered')
          .maybeSingle();

        if (!activeOffer) {
          await promoteNextFromWaitlist(admin as any, gid);
        }
      }

      results.task2_expired_pending = { processed: expiredCount };
    }
  } catch (err) {
    console.error('[cron/process-subscriptions] Task 2 failed:', err);
    results.task2_expired_pending = { error: String(err) };
  }

  // ─── TASK 2b: Expire abandoned renewal/reactivation payment rows ──
  try {
    if (dryRun) {
      const { data: stalePending } = await admin
        .from('subscription_payments')
        .select('id, enrollment_id, type')
        .in('type', ['subscription_renewal', 'subscription_reactivation'])
        .eq('status', 'PENDING')
        .lt('checkout_expires_at', nowIso);
      results.task2b_expired_renewal_payments = {
        would_process: (stalePending ?? []).length,
        rows: stalePending ?? [],
      };
    } else {
      const { error, count } = await admin
        .from('subscription_payments')
        .update({ status: 'expired' })
        .in('type', ['subscription_renewal', 'subscription_reactivation'])
        .eq('status', 'PENDING')
        .lt('checkout_expires_at', nowIso);

      results.task2b_expired_renewal_payments = { processed: count ?? 0, error: error?.message };
    }
  } catch (err) {
    console.error('[cron/process-subscriptions] Task 2b failed:', err);
    results.task2b_expired_renewal_payments = { error: String(err) };
  }

  // ─── TASK 3: Expire waitlist offers ──────────────────
  //
  // expire_waitlist_offers() returns a single jsonb object
  //   { ok: true, affected_groups: uuid[] }
  // — not a row set, and not the student ids. So read the rows we are about
  // to expire first (that is the only place student_id lives), then use
  // affected_groups to confirm which of them the RPC actually flipped.
  try {
    const { data: dueOffers, error: dueErr } = await admin
      .from('group_waitlist_entries')
      .select('id, group_id, student_id')
      .eq('status', 'offered')
      .lt('offer_expires_at', nowIso);
    if (dueErr) throw dueErr;

    if (dryRun) {
      results.task3_waitlist_offers = {
        would_expire: (dueOffers ?? []).length,
        rows: dueOffers ?? [],
      };
    } else {
      const { data: rpcResult, error: rpcErr } = await admin.rpc('expire_waitlist_offers');
      if (rpcErr) throw rpcErr;

      const affectedGroups = new Set<string>(
        (rpcResult as { affected_groups?: string[] } | null)?.affected_groups ?? []
      );

      // Confirm by id which of the rows we read are now 'expired'. They were
      // all 'offered' a moment ago, so anything now 'expired' was expired by
      // the call above — no clock comparison, no guessing.
      const dueIds = (dueOffers ?? []).map((r) => r.id);
      let lapsed: { id: string; group_id: string; student_id: string }[] = [];
      if (dueIds.length) {
        const { data: confirmed, error: confirmErr } = await admin
          .from('group_waitlist_entries')
          .select('id, group_id, student_id')
          .in('id', dueIds)
          .eq('status', 'expired');
        if (confirmErr) throw confirmErr;
        lapsed = (confirmed ?? []) as typeof lapsed;
      }

      // Notify every student whose offer lapsed — a group can have more than
      // one expiring entry, and each of those students is owed the notice.
      if (lapsed.length) {
        const { error: notifErr } = await admin.from('notifications').insert(
          lapsed.map((r) => ({
            user_id: r.student_id,
            type: 'waitlist_offer_expired',
            title: 'Waitlist offer expired',
            message: 'Your waitlist spot offer has expired. You remain on the waitlist.',
            link: `/student/groups/${r.group_id}`,
            group_id: r.group_id,
          }))
        );
        // Never let a failed notify block the re-promotion below.
        if (notifErr) console.warn('[cron/process-subscriptions] Task 3 notify failed:', notifErr);
      }

      for (const gid of affectedGroups) {
        await promoteNextFromWaitlist(admin as any, gid);
      }

      results.task3_waitlist_offers = {
        expired: lapsed.length,
        groups_repromoted: affectedGroups.size,
      };
    }
  } catch (err) {
    console.error('[cron/process-subscriptions] Task 3 failed:', err);
    results.task3_waitlist_offers = { error: String(err) };
  }

  // ─── TASK 4: Payment reminders ────────────────────────────────────
  // Only send when next_payment_due_at is within [grace_period_days_snapshot] days from now.
  // This prevents reminders going out immediately after activation or for advance-paid cycles.
  try {
    const twentyThreeHoursAgo = new Date(now.getTime() - 23 * 60 * 60 * 1000).toISOString();

    const { data: candidates } = await admin
      .from('group_enrollments')
      .select('id, student_id, group_id, next_payment_due_at, grace_period_days_snapshot, reminder_count')
      .eq('enrollment_type', 'SUBSCRIPTION')
      // Stripe owns the cycle for these — it charges, retries and duns them
      // itself. Running our reminders/grace/suspension against them too would
      // suspend a student while Stripe is still successfully retrying.
      .not('billing_provider', 'in', '(stripe,credits,one_time)')
      .eq('status', 'ACTIVE')
      .eq('cancel_at_period_end', false)
      .not('next_payment_due_at', 'is', null)
      .or(`last_reminder_sent_at.is.null,last_reminder_sent_at.lt.${twentyThreeHoursAgo}`);

    const toRemind: typeof candidates = [];

    for (const e of candidates ?? []) {
      const dueDate = new Date(e.next_payment_due_at!);
      const graceDays = e.grace_period_days_snapshot ?? 7;
      const msUntilDue = dueDate.getTime() - now.getTime();
      const daysUntilDue = msUntilDue / 86400000;

      // Only remind when within the grace window. Skip if:
      //   - payment is more than graceDays away (too early — advance payment or freshly activated)
      //   - payment is already overdue (daysUntilDue < 0; Task 5 handles that transition)
      if (daysUntilDue > graceDays || daysUntilDue < 0) continue;

      toRemind!.push(e);
    }

    if (dryRun) {
      results.task4_reminders = {
        would_send: toRemind!.length,
        rows: toRemind!.map((e) => ({
          enrollment_id: e.id,
          group_id: e.group_id,
          next_payment_due_at: e.next_payment_due_at,
          days_until_due: Math.round(
            (new Date(e.next_payment_due_at!).getTime() - now.getTime()) / 86400000
          ),
          current_reminder_count: e.reminder_count,
        })),
      };
    } else {
      let remindersSent = 0;

      for (const e of toRemind!) {
        const dueDate = new Date(e.next_payment_due_at!);

        await admin.from('group_enrollments').update({
          last_reminder_sent_at: nowIso,
          reminder_count: (e.reminder_count ?? 0) + 1,
        }).eq('id', e.id);

        await admin.from('notifications').insert({
          user_id: e.student_id,
          type: 'subscription_payment_reminder',
          title: 'Subscription payment due',
          message: `Your subscription payment is due on ${dueDate.toLocaleDateString('en-TT')}.`,
          link: `/student/subscriptions/${e.id}/pay`,
          group_id: e.group_id,
          metadata: { enrollment_id: e.id },
        });

        remindersSent++;
      }

      results.task4_reminders = { sent: remindersSent };
    }
  } catch (err) {
    console.error('[cron/process-subscriptions] Task 4 failed:', err);
    results.task4_reminders = { error: String(err) };
  }

  // ─── TASK 5: Enter grace period ──────────────────────────────────
  try {
    // `billing_provider` decides what the student is TOLD to do. A cash
    // student has no card on file and no checkout to return to — pointing them
    // at /pay is an instruction they cannot follow, and the money is meant to
    // reach the tutor by hand.
    const { data: overdue } = await admin
      .from('group_enrollments')
      .select('id, student_id, group_id, grace_period_days_snapshot, billing_provider')
      .eq('enrollment_type', 'SUBSCRIPTION')
      // Stripe owns the cycle for these — it charges, retries and duns them
      // itself. Running our reminders/grace/suspension against them too would
      // suspend a student while Stripe is still successfully retrying.
      .not('billing_provider', 'in', '(stripe,credits,one_time)')
      .eq('status', 'ACTIVE')
      .eq('cancel_at_period_end', false)
      .lt('next_payment_due_at', nowIso);

    if (dryRun) {
      results.task5_grace = {
        would_process: (overdue ?? []).length,
        rows: (overdue ?? []).map((e) => ({ enrollment_id: e.id, group_id: e.group_id })),
      };
    } else {
      let graced = 0;
      // Collected across the whole run and sent once per tutor at the end.
      // One notification per overdue student, none of them naming anybody, is
      // how a tutor with six overdue students learns nothing six times.
      const tutorOverdue = new Map<string, Array<{
        groupId: string;
        groupName: string;
        studentId: string;
        isCash: boolean;
        graceEnd: string;
      }>>();

      for (const e of overdue ?? []) {
        const graceDays = e.grace_period_days_snapshot ?? 7;
        const graceEnd = new Date(now.getTime() + graceDays * 24 * 60 * 60 * 1000).toISOString();

        await admin.from('group_enrollments').update({
          status: 'GRACE',
          payment_status: 'OVERDUE',
          grace_period_ends_at: graceEnd,
        }).eq('id', e.id);

        const { data: group } = await admin.from('groups').select('name, tutor_id').eq('id', e.group_id).single();
        const isCash = (e as any).billing_provider === 'cash';
        await admin.from('notifications').insert([{
          user_id: e.student_id,
          type: 'subscription_grace_started',
          title: 'Payment overdue',
          message: isCash
            ? `Your place in "${group?.name}" is overdue. Pay your tutor within ${graceDays} days to keep it.`
            : `Your subscription to "${group?.name}" is overdue. You have ${graceDays} days to renew before access is suspended.`,
          // A cash student is sent to the class, not to a checkout they cannot
          // complete. Their tutor is the payment method.
          link: isCash ? `/student/classes/${e.group_id}` : `/student/subscriptions/${e.id}/pay`,
          group_id: e.group_id,
        }]);

        // The tutor is told ONCE, after the loop, with names. See below.
        if (group?.tutor_id) {
          const bucket = tutorOverdue.get(group.tutor_id) ?? [];
          bucket.push({
            groupId: e.group_id,
            groupName: group?.name ?? 'your class',
            studentId: e.student_id,
            isCash,
            graceEnd,
          });
          tutorOverdue.set(group.tutor_id, bucket);
        }
        graced++;
      }

      // ── One email per tutor, naming who is behind ────────────────────────
      //
      // A tutor cannot act on "a student's subscription is overdue". They can
      // act on a list of names, and on a class they can go and open. Cash rows
      // are marked, because those are the ones the tutor themselves has to
      // collect and record — nothing else in the system will settle them.
      //
      // Non-fatal throughout: the enrolments have already been moved to GRACE,
      // and failing the task now would re-run task 5 against rows that are no
      // longer ACTIVE, which does nothing except lose the email.
      for (const [tutorId, rows] of tutorOverdue) {
        try {
          const { data: tutor } = await admin
            .from('profiles')
            .select('full_name, email')
            .eq('id', tutorId)
            .maybeSingle();

          const { data: students } = await admin
            .from('profiles')
            .select('id, full_name, display_name')
            .in('id', rows.map((r) => r.studentId));
          const nameOf = (id: string) => {
            const prof = (students ?? []).find((p: any) => p.id === id) as any;
            return prof?.display_name || prof?.full_name || 'A student';
          };

          const cashCount = rows.filter((r) => r.isCash).length;
          const groups = [...new Set(rows.map((r) => r.groupName))];

          await admin.from('notifications').insert({
            user_id: tutorId,
            type: 'subscription_grace_started',
            title: rows.length === 1 ? 'A student is behind on payment' : `${rows.length} students are behind on payment`,
            message:
              rows.length === 1
                ? `${nameOf(rows[0].studentId)} is overdue in "${rows[0].groupName}".`
                : `${rows.length} students are overdue across ${groups.length === 1 ? `"${groups[0]}"` : `${groups.length} classes`}.`,
            link: `/tutor/classes/${rows[0].groupId}`,
            group_id: rows[0].groupId,
          });

          if ((tutor as any)?.email) {
            const { subject, html, text } = renderEmail({
              family: 'payment-problem',
              subject:
                rows.length === 1
                  ? `${nameOf(rows[0].studentId)} is behind on payment`
                  : `${rows.length} students are behind on payment`,
              heading: 'Payments to chase',
              intro: (tutor as any).full_name
                ? `Hi ${(tutor as any).full_name}, these places are overdue.`
                : 'These places are overdue.',
              blocks: [
                {
                  kind: 'details',
                  rows: rows.map((r) => ({
                    label: nameOf(r.studentId),
                    value: r.isCash
                      ? `${r.groupName} · pay you in cash`
                      : r.groupName,
                  })),
                },
                ...(cashCount > 0
                  ? [{
                      kind: 'paragraph' as const,
                      text:
                        cashCount === 1
                          ? 'One of these is a cash place. Once you have the money, record it on the class Payments screen — nothing else will mark it paid.'
                          : `${cashCount} of these are cash places. Once you have the money, record each one on the class Payments screen — nothing else will mark them paid.`,
                    }]
                  : []),
                {
                  kind: 'paragraph' as const,
                  text: 'They keep access during the grace period. After that their place is suspended automatically.',
                },
              ],
              cta: {
                label: 'Open Payments',
                href: `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/tutor/classes/${rows[0].groupId}`,
              },
            });
            await sendEmail({ to: (tutor as any).email, subject, html, text });
          }
        } catch (mailErr) {
          console.error('[cron/process-subscriptions] tutor overdue digest failed:', mailErr);
        }
      }

      results.task5_grace = { processed: graced, tutors_notified: tutorOverdue.size };
    }
  } catch (err) {
    console.error('[cron/process-subscriptions] Task 5 failed:', err);
    results.task5_grace = { error: String(err) };
  }

  // ─── TASK 6: Suspend (grace elapsed) ─────────────────────────────
  try {
    const { data: toSuspend } = await admin
      .from('group_enrollments')
      .select('id, student_id, group_id, billing_provider')
      .eq('enrollment_type', 'SUBSCRIPTION')
      // Stripe owns the cycle for these — it charges, retries and duns them
      // itself. Running our reminders/grace/suspension against them too would
      // suspend a student while Stripe is still successfully retrying.
      .not('billing_provider', 'in', '(stripe,credits,one_time)')
      .eq('status', 'GRACE')
      .eq('cancel_at_period_end', false)
      .lt('grace_period_ends_at', nowIso);

    if (dryRun) {
      results.task6_suspended = {
        would_process: (toSuspend ?? []).length,
        rows: (toSuspend ?? []).map((e) => ({ enrollment_id: e.id, group_id: e.group_id })),
      };
    } else {
      let suspended = 0;

      for (const e of toSuspend ?? []) {
        await admin.from('group_enrollments').update({ status: 'SUSPENDED' }).eq('id', e.id);
        await admin.from('group_members').update({ status: 'suspended' })
          .eq('group_id', e.group_id)
          .eq('user_id', e.student_id)
          .eq('status', 'approved');

        const { data: group } = await admin.from('groups').select('name, tutor_id').eq('id', e.group_id).single();
        const notifications: any[] = [{
          user_id: e.student_id,
          type: 'subscription_suspended',
          title: 'Subscription suspended',
          message: (e as any).billing_provider === 'cash'
            ? `Your place in "${group?.name}" has been suspended. Speak to your tutor to settle it and get back in.`
            : `Your subscription to "${group?.name}" has been suspended due to non-payment.`,
          // Same reason as the grace notice: a cash student has no checkout to
          // return to, and sending them to one is a dead end at the moment they
          // most need a way back.
          link: (e as any).billing_provider === 'cash'
            ? `/student/classes/${e.group_id}`
            : `/student/subscriptions/${e.id}/pay`,
          group_id: e.group_id,
        }];
        if (group?.tutor_id) {
          notifications.push({
            user_id: group.tutor_id,
            type: 'subscription_suspended',
            title: 'Student suspended',
            message: `A student's place in "${group?.name}" has been suspended for non-payment.`,
            link: `/tutor/classes/${e.group_id}`,
            group_id: e.group_id,
          });
        }
        await admin.from('notifications').insert(notifications);
        suspended++;
      }

      results.task6_suspended = { processed: suspended };
    }
  } catch (err) {
    console.error('[cron/process-subscriptions] Task 6 failed:', err);
    results.task6_suspended = { error: String(err) };
  }

  // How long a credit month's place is held past its end date while the
  // student decides whether to subscribe. Matches GRACE_DAYS_AFTER in
  // secure-spot-transitions: the two are the same promise to the student and
  // should not drift apart.
  const CREDIT_GRACE_DAYS = 7;

  // ─── TASK 7: Complete finished credit months ──────────────────────
  // A month bought with credits ends when its period does. The seat is
  // released (and offered to the waitlist), and the student is invited to
  // subscribe. A student who already subscribed to continue has been moved
  // to billing_provider 'stripe' by their first payment, so is not here.
  try {
    const { data: finished } = await admin
      .from('group_enrollments')
      .select('id, group_id, student_id, plan_price_ttd')
      .eq('enrollment_type', 'SUBSCRIPTION')
      .eq('billing_provider', 'credits')
      .eq('status', 'ACTIVE')
      // Not the moment the month ends — the moment the GRACE WINDOW after it
      // does. A credit month is a place a tutor chose to give, and it now
      // ends the way a secured place does: held for a week past its date
      // while the student decides, then released. Nothing is charged during
      // it; the seat is simply not resold yet.
      .lt('current_period_end', new Date(now.getTime() - CREDIT_GRACE_DAYS * 86_400_000).toISOString());

    if (dryRun) {
      results.task7_credit_months_completed = {
        would_process: (finished ?? []).length,
        rows: (finished ?? []).map((e) => ({ enrollment_id: e.id, group_id: e.group_id })),
      };
    } else {
      let completed = 0;
      const freedGroupIds = new Set<string>();

      for (const e of finished ?? []) {
        const { data: updated } = await admin
          .from('group_enrollments')
          .update({ status: 'COMPLETED', removal_reason: 'credit_month_ended', updated_at: nowIso })
          .eq('id', e.id)
          .eq('status', 'ACTIVE')
          .eq('billing_provider', 'credits')
          .select('id')
          .maybeSingle();
        if (!updated) continue;

        await admin
          .from('group_members')
          .update({ status: 'removed' })
          .eq('group_id', e.group_id)
          .eq('user_id', e.student_id)
          .neq('status', 'removed');

        const { data: group } = await admin.from('groups').select('name').eq('id', e.group_id).single();
        const { error: notifyError } = await admin.from('notifications').insert({
          user_id: e.student_id,
          type: 'credit_month_ended',
          title: 'Your month is over',
          message: `Your month in "${group?.name ?? 'your class'}" has ended. Subscribe to keep your place.`,
          link: `/student/explore/${e.group_id}`,
          group_id: e.group_id,
        });
        if (notifyError) console.warn('[cron/process-subscriptions] Task 7 notification failed:', notifyError.message);

        // ── And an email, not only a bell ────────────────────────────────
        // The in-app notification above is seen by whoever happens to open the
        // app. This month has just ENDED and the seat has gone back to the
        // waitlist, so the person who most needs to hear it is the student who
        // has stopped visiting. That is an email, not a badge.
        //
        // They resubscribe at the FULL monthly price. Credits paid for the
        // month that just finished and play no part in what follows — the very
        // reason a credit month never renews is that renewing it would bill
        // the subsidised figure for ever.
        const link = `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/student/explore/${e.group_id}`;
        const { data: student } = await admin
          .from('profiles')
          .select('email, full_name')
          .eq('id', e.student_id)
          .maybeSingle();

        if (student?.email) {
          const className = group?.name ?? 'your class';
          const price = Number(e.plan_price_ttd ?? 0);
          // Family 10, matching the secure-spot lapse mail: a change to
          // something already agreed, where the sentence that must survive is
          // that nothing is being charged on its own.
          const mail = renderEmail({
            family: 'schedule-change',
            subject: `Your month in ${className} has ended`,
            heading: 'Subscribe to continue your class',
            intro: `Hi ${student.full_name ?? 'there'},`,
            eyebrow: 'Your credit month is over',
            blocks: [
              {
                kind: 'details',
                rows: [
                  { label: 'Class', value: className, strong: true },
                  {
                    label: 'To continue',
                    value: price > 0 ? `TT$${price} a month` : 'See the class page',
                  },
                ],
              },
              {
                kind: 'notice',
                tone: 'success',
                title: 'Nothing has been charged',
                body:
                  'Your credits covered that month, and your place was held for a week afterwards while you decided. Nothing was charged at any point, and nothing renews on its own.',
              },
              {
                kind: 'paragraph',
                text:
                  'That week is now up and your place has gone back to the class, so if it is popular it is worth subscribing soon. If you would rather stop, there is nothing to do.',
              },
            ],
            cta: { label: `Subscribe to ${className}`, href: link },
          });

          // sendEmail never throws; it reports failure in the result. A send
          // that never left the building must not be treated as one that did —
          // the mistake that left two secure-spot students marked reminded and
          // silent on 2026-10-14.
          const sent = await sendEmail({
            to: student.email,
            subject: mail.subject,
            html: mail.html,
            text: mail.text,
          });
          if (!sent.success) {
            console.warn(
              `[cron/process-subscriptions] Task 7 email failed for ${e.id}: ${sent.error ?? 'send failed'}`
            );
          }
        }

        freedGroupIds.add(e.group_id);
        completed++;
      }

      for (const gid of freedGroupIds) {
        await promoteNextFromWaitlist(admin as any, gid);
      }

      results.task7_credit_months_completed = { processed: completed };
    }
  } catch (err) {
    console.error('[cron/process-subscriptions] Task 7 failed:', err);
    results.task7_credit_months_completed = { error: String(err) };
  }

  // ─── TASK 8: Warn a credit month before it ends ───────────────────
  // Task 7 tells a student their month is over. This tells them it is ABOUT
  // to be, which is the email that actually earns anything: asking someone to
  // subscribe to a class they are still attending converts far better than
  // asking after their place has gone. Secure spot learned this already —
  // secure-spot-transitions reminds a week out and again three days out — and
  // a credit month had none of it.
  //
  // Three steps, the same as secure spot: a week out, three days out, and
  // three days INTO the grace window — after the month has technically ended
  // but while the place is still held, which is the moment it is both urgent
  // and still actionable.
  const CREDIT_REMIND_DAY_OFFSETS = [7, 3, -3];
  try {
    const { data: ending } = await admin
      .from('group_enrollments')
      .select('id, group_id, student_id, plan_price_ttd, current_period_end, reminder_count')
      .eq('enrollment_type', 'SUBSCRIPTION')
      .eq('billing_provider', 'credits')
      .eq('status', 'ACTIVE')
      // Includes months already past their end date but still inside the
      // grace window, which is where the third reminder lands.
      .gt('current_period_end', new Date(now.getTime() - CREDIT_GRACE_DAYS * 86_400_000).toISOString())
      .lt('reminder_count', CREDIT_REMIND_DAY_OFFSETS.length);

    // Which step is due, or null. "Due on or before today" rather than "today
    // exactly", so a missed run or a failed send is picked up tomorrow instead
    // of that step being skipped for good.
    const dueStep = (periodEnd: string, sentSoFar: number): number | null => {
      for (let i = sentSoFar; i < CREDIT_REMIND_DAY_OFFSETS.length; i++) {
        const due = new Date(periodEnd).getTime() - CREDIT_REMIND_DAY_OFFSETS[i] * 86_400_000;
        if (due <= Date.now()) return i;
      }
      return null;
    };

    const candidates = (ending ?? []).filter(
      (e) => e.current_period_end && dueStep(e.current_period_end, Number(e.reminder_count ?? 0)) !== null
    );

    if (dryRun) {
      results.task8_credit_month_reminders = {
        would_send: candidates.length,
        rows: candidates.map((e) => ({ enrollment_id: e.id, period_end: e.current_period_end })),
      };
    } else {
      let sentCount = 0;
      for (const e of candidates) {
        const step = dueStep(e.current_period_end as string, Number(e.reminder_count ?? 0));
        if (step === null) continue;

        const { data: student } = await admin
          .from('profiles')
          .select('email, full_name')
          .eq('id', e.student_id)
          .maybeSingle();
        if (!student?.email) continue;

        const { data: group } = await admin.from('groups').select('name').eq('id', e.group_id).single();
        const className = group?.name ?? 'your class';
        const price = Number(e.plan_price_ttd ?? 0);
        const endsOn = new Date(e.current_period_end as string).toLocaleDateString('en-TT', {
          weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/Port_of_Spain',
        });
        const daysLeft = CREDIT_REMIND_DAY_OFFSETS[step];
        // A negative offset is a day INSIDE the grace window: the month has
        // ended, the place is still held, and this is the last word before
        // the seat is resold.
        const inGrace = daysLeft < 0;
        const heldUntil = new Date(
          new Date(e.current_period_end as string).getTime() + CREDIT_GRACE_DAYS * 86_400_000
        ).toLocaleDateString('en-TT', {
          weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/Port_of_Spain',
        });
        const link = `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/student/explore/${e.group_id}`;

        const mail = renderEmail({
          family: 'schedule-change',
          subject: inGrace
            ? `Your place in ${className} is held until ${heldUntil}`
            : daysLeft <= 3
              ? `Only ${daysLeft} days left in ${className}`
              : `Your month in ${className} ends ${endsOn}`,
          heading: inGrace
            ? 'Your place is still held'
            : daysLeft <= 3
              ? 'Your place ends this week'
              : 'Your month is ending soon',
          intro: `Hi ${student.full_name ?? 'there'},`,
          eyebrow: 'Subscribe to keep your place',
          blocks: [
            {
              kind: 'details',
              rows: [
                { label: 'Class', value: className, strong: true },
                inGrace
                  ? { label: 'Place held until', value: heldUntil }
                  : { label: 'Your month ends', value: endsOn },
                { label: 'To continue', value: price > 0 ? `TT$${price} a month` : 'See the class page' },
              ],
            },
            {
              kind: 'notice',
              // Each step says the thing that is true at that moment. A week
              // out the useful fact is that nothing is charged on its own;
              // later it is the seat that is at stake, not the saving.
              tone: daysLeft <= 3 ? 'warning' : 'success',
              title: inGrace
                ? `Your place is held until ${heldUntil}`
                : daysLeft <= 3
                  ? 'Your place is held for a week after your month ends'
                  : 'Nothing will be charged automatically',
              body: inGrace
                ? 'Your month has ended, but your tutor is holding your place a little longer. Subscribe before the date above and you keep the same seat without a break; after it, the seat goes back to the waitlist.'
                : daysLeft <= 3
                  ? 'When your month ends your place is held for seven more days while you decide. Nothing is charged during that time, and subscribing before it is up keeps the same seat.'
                  : 'Your credits covered this month. Nothing renews on its own, so you will only be charged if you choose to subscribe.',
            },
            {
              kind: 'paragraph',
              text: inGrace
                ? `If you would rather stop, there is nothing to do — your place ends after ${heldUntil}.`
                : 'If you would rather stop, there is nothing to do — your place simply ends.',
            },
          ],
          cta: { label: `Subscribe to ${className}`, href: link },
        });

        const sent = await sendEmail({
          to: student.email,
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
        });
        // The counter moves ONLY on a confirmed send. sendEmail reports a
        // suppressed or disabled send as success with a sentinel id, and a
        // real failure as success:false; bumping regardless is what left two
        // secure-spot students marked reminded and silent on 2026-10-14.
        if (!sent.success) {
          console.warn(`[cron/process-subscriptions] Task 8 email failed for ${e.id}: ${sent.error ?? 'send failed'}`);
          continue;
        }

        await admin
          .from('group_enrollments')
          .update({
            reminder_count: step + 1,
            last_reminder_sent_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', e.id)
          .eq('status', 'ACTIVE');
        sentCount++;
      }
      results.task8_credit_month_reminders = { sent: sentCount };
    }
  } catch (err) {
    console.error('[cron/process-subscriptions] Task 8 failed:', err);
    results.task8_credit_month_reminders = { error: String(err) };
  }

  // ─── TASK 9: Complete finished crash courses ──────────────────────
  // A crash course (billing_provider 'one_time', migration 285) was paid once
  // and its access runs to the last instant of the course's end date
  // (current_period_end, set at activation). Once that has passed the
  // enrolment is COMPLETED and the roster row removed, the way Task 7 ends a
  // credit month — but with no grace week and no "subscribe to continue": the
  // course is over. Nothing is charged, ever. The tutor's held share is
  // released by flip_owed_to_release_ready (migration 286), not here.
  //
  // GRACE and SUSPENDED are included only defensively: Tasks 5–6 never put a
  // crash course there.
  try {
    const { data: finishedCourses } = await admin
      .from('group_enrollments')
      .select('id, group_id, student_id')
      .eq('enrollment_type', 'SUBSCRIPTION')
      .eq('billing_provider', 'one_time')
      .in('status', ['ACTIVE', 'GRACE', 'SUSPENDED'])
      .lt('current_period_end', nowIso);

    if (dryRun) {
      results.task9_crash_courses_completed = {
        would_process: (finishedCourses ?? []).length,
        rows: (finishedCourses ?? []).map((e) => ({ enrollment_id: e.id, group_id: e.group_id })),
      };
    } else {
      let completed = 0;
      const groupNames = new Map<string, string>();

      for (const e of finishedCourses ?? []) {
        const { data: updated } = await admin
          .from('group_enrollments')
          .update({ status: 'COMPLETED', removal_reason: 'course_ended', updated_at: nowIso })
          .eq('id', e.id)
          .eq('billing_provider', 'one_time')
          .in('status', ['ACTIVE', 'GRACE', 'SUSPENDED'])
          .select('id')
          .maybeSingle();
        if (!updated) continue;

        await admin
          .from('group_members')
          .update({ status: 'removed' })
          .eq('group_id', e.group_id)
          .eq('user_id', e.student_id)
          .neq('status', 'removed');

        if (!groupNames.has(e.group_id)) {
          const { data: g } = await admin.from('groups').select('name').eq('id', e.group_id).maybeSingle();
          groupNames.set(e.group_id, (g as { name?: string } | null)?.name ?? 'your course');
        }
        // notifications.type 'course_ended' arrives with migration 285; without
        // it this insert is refused and only the bell is missed.
        const { error: notifyError } = await admin.from('notifications').insert({
          user_id: e.student_id,
          type: 'course_ended',
          title: 'Your course has finished',
          message: `"${groupNames.get(e.group_id)}" has ended. It was a one-time payment, so nothing more will be charged.`,
          link: `/student/explore/${e.group_id}`,
          group_id: e.group_id,
        });
        if (notifyError) console.warn('[cron/process-subscriptions] Task 9 notification failed:', notifyError.message);

        completed++;
      }

      results.task9_crash_courses_completed = { processed: completed };
    }
  } catch (err) {
    console.error('[cron/process-subscriptions] Task 9 failed:', err);
    results.task9_crash_courses_completed = { error: String(err) };
  }

  // Every task above swallows its own error so one failure cannot stop the
  // rest of the run. That is deliberate — but the response must still say so,
  // otherwise a task can no-op for months while the cron reports success.
  const failedTasks = Object.entries(results)
    .filter(([, v]) => v && typeof v === 'object' && (v as { error?: unknown }).error)
    .map(([k]) => k);

  if (failedTasks.length) {
    console.error('[cron/process-subscriptions] tasks failed:', failedTasks.join(', '));
  }

  return NextResponse.json(
    { ok: failedTasks.length === 0, failed_tasks: failedTasks, ran_at: nowIso, ...results },
    { status: failedTasks.length ? 500 : 200 }
  );
}
