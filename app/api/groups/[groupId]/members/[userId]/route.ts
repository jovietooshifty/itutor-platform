import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { promoteNextFromWaitlist } from '@/lib/services/waitlistService';
import { resolveGroupActor, auditAdminOverride } from '@/lib/auth/groupAccess';
import { notifyParentsChildLeftClass, notifyStudentTutorApprovedJoin } from '@/lib/server/classRequestNotify';
import { isPaidGroup } from '@/lib/payments/groupPricing';
import { refundCourseFee } from '@/lib/payments/courseFeeRefund';
import { getStripeClient } from '@/lib/payments/stripeClient';
import { type StopBillingMode, stopSubscriptionBilling } from '@/lib/payments/leaveClassBilling';
import { trackForUser } from '@/lib/analytics/track';
import { PRODUCT_EVENTS } from '@/lib/analytics/events';
import { syncProfileNow } from '@/lib/customerio/sync';

type Params = { params: Promise<{ groupId: string; userId: string }> };

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// PATCH /api/groups/[groupId]/members/[userId] - approve or deny a join request (tutor only)
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const { groupId, userId } = await params;
    const supabase = await getServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const service = getServiceClient();

    const actor = await resolveGroupActor({ groupId, userId: user.id, email: user.email, columns: 'subject, pricing_model, price_monthly, price_per_course' });
    if (actor.notFound) return NextResponse.json({ error: 'Group not found' }, { status: 404 });
    if (!actor.authorized) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const { status }: { status: 'approved' | 'denied' } = await request.json();

    if (!['approved', 'denied'].includes(status)) {
      return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
    }

    // Read first, so the approval email goes out once — on the pending ->
    // approved transition — and not again if the tutor re-saves the row.
    const { data: before } = await service
      .from('group_members')
      .select('status')
      .eq('group_id', groupId)
      .eq('user_id', userId)
      .maybeSingle();
    const wasApproved = (before as { status?: string } | null)?.status === 'approved';

    const { data: member, error } = await service
      .from('group_members')
      .update({ status })
      .eq('group_id', groupId)
      .eq('user_id', userId)
      .select()
      .single();

    if (error) throw error;

    await auditAdminOverride(actor, 'member.update', { targetUserId: userId, status });

    // The pending -> seat transition. Until the tutor approves, the student
    // holds no seat and customerio_profiles_v1 does not count them, so this is
    // the moment the join becomes real. trackForUser because the cookies here
    // belong to the tutor doing the approving, not the student being approved.
    if (status === 'approved') {
      await trackForUser(
        PRODUCT_EVENTS.CLASS_JOINED,
        {
          group_id: groupId,
          class_name: (actor.group as any).name ?? null,
          tutor_id: (actor.group as any).tutor_id ?? null,
          tutor_name: null,
          joined_at: new Date().toISOString(),
          subject: (actor.group as any).subject ?? null,
          membership: 'enrolled',
          seat_source: 'tutor_approval',
          is_paid: false,
        },
        { userId, dedupeKey: `join:${groupId}:${userId}` }
      );
      await syncProfileNow(userId);
    }

    // 'ENROLLMENT_CONFIRMED' was not a permitted notifications.type, so this
    // insert threw and was swallowed by the catch below — students were never
    // told their request had been approved. Migration 203 adds
    // 'join_request_approved'; the error is now logged rather than discarded
    // so a future type mismatch is visible instead of silent.
    try {
      const { error: notifyError } = await service.from('notifications').insert({
        user_id: userId,
        type: status === 'approved' ? 'join_request_approved' : 'booking_declined',
        title:
          status === 'approved'
            ? `You're approved to join ${actor.group.name}`
            : 'Group request declined',
        message:
          status === 'approved'
            ? `Your request to join "${actor.group.name}" was approved. You can now complete your enrolment.`
            : `Your request to join "${actor.group.name}" was not approved.`,
        // Deep-link to the class so an approved student can carry straight on
        // to payment, rather than landing on a list and hunting for it.
        link:
          status === 'approved'
            ? `/student/explore/${groupId}`
            : '/student/explore',
        group_id: groupId,
      });
      if (notifyError) {
        console.error('[members PATCH] notification insert failed:', notifyError);
      }
    } catch (err) {
      console.error('[members PATCH] notification threw:', err);
    }

    // The email the student never got. The bell above only reaches someone
    // who opens the app; a student who asked and closed the tab heard nothing.
    // On a paid class it tells them to pay, which is now what the class page
    // asks of an approved student. Never fails the approval itself.
    if (status === 'approved' && !wasApproved) {
      try {
        const g = actor.group as any;
        await notifyStudentTutorApprovedJoin(service, {
          studentId: userId,
          groupId,
          className: g.name ?? 'your class',
          paid: isPaidGroup(g),
          priceTtd: g.pricing_model === 'ONE_TIME' ? (g.price_per_course != null ? Number(g.price_per_course) : null) : g.price_monthly != null ? Number(g.price_monthly) : null,
        });
      } catch (err) {
        console.error('[members PATCH] approval email failed:', err);
      }
    }

    return NextResponse.json({ member });
  } catch (err) {
    console.error('[PATCH /api/groups/[groupId]/members/[userId]]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// DELETE /api/groups/[groupId]/members/[userId]
// Student self-leave keeps paid access until period end.
// Tutor removal records the removal and cancels the enrollment.
// The refund is separately approved by an admin (see /api/admin/lesson-payments/refund).
export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const { groupId, userId } = await params;
    const supabase = await getServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const admin = getServiceClient();
    const { data: group } = await admin
      .from('groups')
      .select('tutor_id, name')
      .eq('id', groupId)
      .single();

    const actor = await resolveGroupActor({ groupId, userId: user.id, email: user.email });
    const isTutor = actor.actingAsTutor;
    const isSelf = userId === user.id;

    if (!isTutor && !isSelf) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));

    if (isSelf) {
      return handleSelfLeave(admin as any, groupId, userId, group as any, !!body.immediate);
    }

    const removalResult = await handleTutorRemoval(admin as any, {
      groupId,
      groupName: group?.name ?? 'this group',
      studentId: userId,
      tutorId: user.id,
    });
    await auditAdminOverride(actor, 'member.remove', { targetUserId: userId });
    return removalResult;
  } catch (err) {
    console.error('[DELETE /api/groups/[groupId]/members/[userId]]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

async function handleSelfLeave(
  admin: any,
  groupId: string,
  userId: string,
  group: any,
  immediate: boolean = false,
) {
  const groupName: string = group?.name ?? 'this group';

  // A linked parent is told whenever a class ends for their child, whatever
  // their approval settings are. Not knowing their child had dropped a class
  // until weeks later is the failure this prevents; the notice is sent after
  // the leave succeeds, and never blocks it.
  const tellParents = async (accessUntil: string | null) => {
    try {
      await notifyParentsChildLeftClass(admin, {
        studentId: userId,
        className: groupName,
        groupId,
        how: 'left',
        accessUntil,
      });
    } catch (e) {
      console.error('[members DELETE] parent leave notice failed:', e);
    }
  };
  const { data: subEnrollment } = await admin
    .from('group_enrollments')
    .select('id, status, current_period_end, cancel_at_period_end, billing_provider')
    .eq('group_id', groupId)
    .eq('student_id', userId)
    .eq('enrollment_type', 'SUBSCRIPTION')
    .in('status', ['ACTIVE', 'GRACE'])
    .maybeSingle();

  // Stop Stripe billing FIRST, for every subscription this student has for
  // this class (including one left on an older enrolment row). Leaving used
  // to change only our database, so Stripe kept charging. If Stripe does not
  // confirm, nothing here changes and the student can simply try again.
  const stopped = await stopStripeBillingForLeave(
    admin,
    groupId,
    userId,
    subEnrollment && !immediate ? 'period_end' : 'now'
  );
  if (!stopped.ok) {
    return NextResponse.json(
      {
        error: 'We could not cancel your payments with Stripe, so you have not left the class. Nothing was changed. Please try again.',
        detail: stopped.error,
      },
      { status: 502 }
    );
  }

  if (subEnrollment) {
    if (immediate) {
      // Cancel subscription AND remove access immediately
      const { error: cancelErr } = await admin
        .from('group_enrollments')
        .update({
          status: 'CANCELLED',
          cancel_at_period_end: false,
          cancelled_at: new Date().toISOString(),
        })
        .eq('id', subEnrollment.id);
      if (cancelErr) {
        // Stripe is already cancelled (a retry is safe: it sees that and
        // carries on), so only our record needs another try.
        return NextResponse.json(
          { error: 'Your payments are cancelled, but we could not finish removing you from the class. Please try again.' },
          { status: 500 }
        );
      }

      await admin
        .from('group_members')
        .delete()
        .eq('group_id', groupId)
        .eq('user_id', userId);

      await admin.from('notifications').insert({
        user_id: userId,
        type: 'group_removal',
        title: 'Left class',
        message: `You have left "${groupName}" and your subscription has been cancelled.`,
        link: `/student/classes`,
        group_id: groupId,
        metadata: { enrollment_id: subEnrollment.id },
      });

      await tellParents(null);

      return NextResponse.json({
        success: true,
        immediate: true,
        note: 'Subscription cancelled and access removed immediately.',
      });
    }

    // Already scheduled (a repeated request): Stripe is confirmed above, so
    // just say so again without sending the notices twice.
    if (subEnrollment.cancel_at_period_end) {
      return NextResponse.json({
        success: true,
        immediate: false,
        access_until: subEnrollment.current_period_end,
        note: 'Subscription cancellation already scheduled.',
      });
    }

    // Cancel subscription only — keep access until period end
    if (!subEnrollment.cancel_at_period_end) {
      const { error: schedErr } = await admin
        .from('group_enrollments')
        .update({ cancel_at_period_end: true, cancelled_at: new Date().toISOString() })
        .eq('id', subEnrollment.id);
      if (schedErr) {
        return NextResponse.json(
          { error: 'Your payments are stopped, but we could not save the change to your class. Please try again.' },
          { status: 500 }
        );
      }
    }

    const accessUntil = subEnrollment.current_period_end
      ? new Date(subEnrollment.current_period_end).toLocaleDateString('en-TT')
      : 'the end of your paid period';

    // A crash course was paid once: there is no subscription to cancel, and
    // leaving is not refunded automatically (lib/payments/courseFeeRefund.ts).
    const isCourse = subEnrollment.billing_provider === 'one_time';
    await admin.from('notifications').insert({
      user_id: userId,
      type: 'subscription_cancellation_scheduled',
      title: isCourse ? 'You left the course' : 'Subscription cancelled',
      message: isCourse
        ? `You have left "${groupName}". It was a one-time payment, so nothing more will be charged. You can still attend until ${accessUntil}.`
        : `Your subscription to "${groupName}" has been cancelled. You still have access until ${accessUntil}.`,
      link: `/student/classes`,
      group_id: groupId,
      metadata: { enrollment_id: subEnrollment.id },
    });

    await tellParents(accessUntil);

    return NextResponse.json({
      success: true,
      immediate: false,
      access_until: subEnrollment.current_period_end,
      note: 'Subscription cancellation scheduled. Access continues until period end.',
    });
  }

  // No active subscription — just remove from class immediately
  const { data: removed, error } = await admin
    .from('group_members')
    .delete()
    .eq('group_id', groupId)
    .eq('user_id', userId)
    .select('user_id');

  if (error) throw error;

  // Not a member any more (a repeated request, or already removed): done,
  // without sending the "left" notices a second time.
  if (!removed || removed.length === 0) {
    return NextResponse.json({ success: true, immediate: true, already_left: true });
  }

  await admin.from('notifications').insert({
    user_id: userId,
    type: 'group_removal',
    title: 'Left class',
    message: `You have left "${groupName}".`,
    link: `/student/classes`,
    group_id: groupId,
  });

  await tellParents(null);

  return NextResponse.json({ success: true, immediate: true });
}

/**
 * Stops Stripe billing for every subscription this student has for this
 * class. Used when the student leaves and when a tutor removes them. Rows already cancelled in our database are included on purpose:
 * before this fix, leaving cancelled the row but not Stripe. Subscriptions
 * Stripe has already ended count as success, so this is safe to repeat.
 */
async function stopStripeBillingForLeave(
  admin: any,
  groupId: string,
  userId: string,
  mode: StopBillingMode
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: rows, error } = await admin
    .from('group_enrollments')
    .select('id, stripe_subscription_id')
    .eq('group_id', groupId)
    .eq('student_id', userId)
    .not('stripe_subscription_id', 'is', null);
  if (error) return { ok: false, error: `Could not read the enrolment: ${error.message}` };

  const subIds = Array.from(
    new Set(((rows ?? []) as { stripe_subscription_id: string | null }[]).map((r) => r.stripe_subscription_id).filter(Boolean))
  ) as string[];
  if (subIds.length === 0) return { ok: true };

  const stripe = getStripeClient();
  for (const id of subIds) {
    const r = await stopSubscriptionBilling(stripe, id, mode);
    if (!r.ok) {
      console.error('[members DELETE] Stripe did not stop billing', { groupId, userId, subscription: id, error: r.error });
      return { ok: false, error: r.error };
    }
  }
  return { ok: true };
}

// ─── Tutor removal ─────────────────────────────────────────────────────────────

async function handleTutorRemoval(
  admin: any,
  args: {
    groupId: string;
    groupName: string;
    studentId: string;
    tutorId: string;
  }
) {
  // 0. Stop Stripe billing FIRST. Removal used to cancel only our records, so
  // Stripe kept charging the removed student. Removal is immediate, so the
  // subscription is cancelled now. If Stripe does not confirm, nothing here
  // changes and the tutor can simply try again. A repeat is safe: a
  // subscription Stripe already ended counts as stopped.
  const stopped = await stopStripeBillingForLeave(admin, args.groupId, args.studentId, 'now');
  if (!stopped.ok) {
    return NextResponse.json(
      {
        error: "We could not cancel this student's payments with Stripe, so they have not been removed. Nothing was changed. Please try again.",
        detail: stopped.error,
      },
      { status: 502 }
    );
  }

  // 1. Find the subscription enrollment for this student
  const { data: subEnrollment } = await admin
    .from('group_enrollments')
    .select(`
      id, status, payment_status, billing_provider,
      activated_subscription_payment_id
    `)
    .eq('group_id', args.groupId)
    .eq('student_id', args.studentId)
    .eq('enrollment_type', 'SUBSCRIPTION')
    .in('status', ['ACTIVE', 'GRACE', 'SUSPENDED'])
    .maybeSingle();

  if (!subEnrollment) {
    // No subscription — just mark the group member as removed
    await admin
      .from('group_members')
      .update({ status: 'removed' })
      .eq('group_id', args.groupId)
      .eq('user_id', args.studentId);

    await admin.from('notifications').insert({
      user_id: args.studentId,
      type: 'group_removal',
      title: 'Removed from group',
      message: `You have been removed from "${args.groupName}".`,
      link: `/student/subscriptions`,
      group_id: args.groupId,
    });

    // A removal is a class ending too, and a parent hears about it the same way
    // — worded as the tutor's decision, not the child's.
    try {
      await notifyParentsChildLeftClass(admin, {
        studentId: args.studentId,
        className: args.groupName,
        groupId: args.groupId,
        how: 'removed',
        accessUntil: null,
      });
    } catch (e) {
      console.error('[members DELETE] parent removal notice failed:', e);
    }

    await promoteNextFromWaitlist(admin, args.groupId);
    return NextResponse.json({ success: true, refund_amount: 0 });
  }

  // 2. Idempotency — was this enrollment already removed?
  const { data: existingRemoval } = await admin
    .from('group_removals')
    .select('id, status, refund_amount_ttd, refund_issued')
    .eq('enrollment_id', subEnrollment.id)
    .in('status', ['auto_processed', 'approved'])
    .maybeSingle();

  if (existingRemoval) {
    return NextResponse.json({
      success: true,
      removal_id: existingRemoval.id,
      refund_amount: Number(existingRemoval.refund_amount_ttd ?? 0),
      refund_issued: !!existingRemoval.refund_issued,
      note: 'Already processed',
    });
  }

  // 2b. A crash course (billing_provider 'one_time', migration 285): the
  // student paid once for the whole course, so removing them before it ends
  // refunds the fee in full, straight away, through Stripe — not a refund
  // queued for an admin. lib/payments/courseFeeRefund.ts holds the rule. After
  // the course's end date refundCourseFee declines and the ordinary path below
  // runs instead.
  if (subEnrollment.billing_provider === 'one_time') {
    const refund = await refundCourseFee(admin, {
      enrollmentId: subEnrollment.id,
      reason: 'tutor_removed',
      groupName: args.groupName,
    });
    if (refund.applicable) {
      const { data: removalRow } = await admin
        .from('group_removals')
        .insert({
          group_id: args.groupId,
          enrollment_id: subEnrollment.id,
          student_id: args.studentId,
          tutor_id: args.tutorId,
          with_cause: false,
          reason_category: 'no_cause',
          explanation: 'Student removed from a crash course by tutor; course fee refunded automatically.',
          evidence_url: null,
          status: 'auto_processed',
          refund_amount_ttd: refund.amountTtd,
          refund_issued: refund.refunded,
        })
        .select('id')
        .maybeSingle();

      await admin
        .from('group_members')
        .update({ status: 'removed' })
        .eq('group_id', args.groupId)
        .eq('user_id', args.studentId);

      await admin.from('notifications').insert({
        user_id: args.studentId,
        type: 'group_removal',
        title: 'Removed from course',
        message: refund.refunded
          ? `You have been removed from "${args.groupName}". The course fee of TT$${refund.amountTtd.toFixed(2)} has been refunded in full.`
          : refund.amountTtd > 0
            ? `You have been removed from "${args.groupName}". Your refund of TT$${refund.amountTtd.toFixed(2)} is being processed by iTutor.`
            : `You have been removed from "${args.groupName}".`,
        link: `/student/subscriptions`,
        group_id: args.groupId,
        metadata: { removal_id: removalRow?.id ?? null, refund_amount: refund.amountTtd },
      });

      try {
        await notifyParentsChildLeftClass(admin, {
          studentId: args.studentId,
          className: args.groupName,
          groupId: args.groupId,
          how: 'removed',
          accessUntil: null,
        });
      } catch (e) {
        console.error('[members DELETE] parent removal notice failed:', e);
      }

      await promoteNextFromWaitlist(admin, args.groupId);
      return NextResponse.json({
        success: true,
        removal_id: removalRow?.id ?? null,
        refund_amount: refund.amountTtd,
        refund_issued: refund.refunded,
        note: refund.refunded
          ? 'Student removed. The course fee was refunded in full.'
          : 'Student removed. The refund needs admin attention.',
      });
    }
  }

  // 3. Find the paid subscription payment (for refund amount)
  const paidPayment = await loadCurrentPaidSubscriptionPayment(
    admin,
    subEnrollment.id,
    subEnrollment.activated_subscription_payment_id
  );

  const refundAmount = Number(paidPayment?.amount_ttd ?? 0);

  // 4. Create the removal record (refund NOT issued yet — admin approves)
  const now = new Date().toISOString();
  const { data: removalRow, error: removalError } = await admin
    .from('group_removals')
    .insert({
      group_id: args.groupId,
      enrollment_id: subEnrollment.id,
      student_id: args.studentId,
      tutor_id: args.tutorId,
      with_cause: false,
      reason_category: 'no_cause',
      explanation: 'Student removed by tutor.',
      evidence_url: null,
      status: 'auto_processed',
      refund_amount_ttd: refundAmount,
      refund_issued: false,
    })
    .select('id')
    .single();

  if (removalError) {
    console.error('[handleTutorRemoval] group_removals insert failed:', removalError);
    return NextResponse.json({ error: removalError.message }, { status: 500 });
  }

  // 5. Cancel the enrollment directly (no RPC dependency)
  const { error: enrollError } = await admin
    .from('group_enrollments')
    .update({
      status: 'CANCELLED',
      cancelled_at: now,
      cancel_at_period_end: false,
    })
    .eq('id', subEnrollment.id);

  if (enrollError) {
    console.error('[handleTutorRemoval] enrollment cancel failed:', enrollError);
    return NextResponse.json({ error: `Failed to cancel enrollment: ${enrollError.message}` }, { status: 500 });
  }

  // 6. Remove from group_members
  const { error: memberError } = await admin
    .from('group_members')
    .update({ status: 'removed' })
    .eq('group_id', args.groupId)
    .eq('user_id', args.studentId);

  if (memberError) {
    console.error('[handleTutorRemoval] member remove failed:', memberError);
    // Non-fatal — enrollment is already cancelled
  }

  // 7. Notify the student
  await admin.from('notifications').insert({
    user_id: args.studentId,
    type: 'subscription_cancellation_finalized',
    title: 'Removed from group',
    message: refundAmount > 0
      ? `You have been removed from "${args.groupName}". A refund of TT$${refundAmount.toFixed(2)} is pending admin approval.`
      : `You have been removed from "${args.groupName}".`,
    link: `/student/subscriptions`,
    group_id: args.groupId,
    metadata: {
      removal_id: removalRow?.id,
      refund_amount: refundAmount,
    },
  });

  await promoteNextFromWaitlist(admin, args.groupId);

  return NextResponse.json({
    success: true,
    removal_id: removalRow?.id,
    refund_amount: refundAmount,
    refund_issued: false,
    note: 'Student removed. Refund requires admin approval.',
  });
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

async function loadCurrentPaidSubscriptionPayment(
  admin: any,
  enrollmentId: string,
  activatedSubscriptionPaymentId: string | null
) {
  if (activatedSubscriptionPaymentId) {
    const { data } = await admin
      .from('subscription_payments')
      .select('id, amount_ttd, lunipay_transaction_id')
      .eq('id', activatedSubscriptionPaymentId)
      .eq('status', 'PAID')
      .maybeSingle();
    if (data) return data;
  }

  const { data } = await admin
    .from('subscription_payments')
    .select('id, amount_ttd, lunipay_transaction_id')
    .eq('enrollment_id', enrollmentId)
    .eq('status', 'PAID')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return data ?? null;
}
