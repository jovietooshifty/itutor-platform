import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { resolveGroupActor, auditAdminOverride } from '@/lib/auth/groupAccess';
import { refundSecuredSpotsForClass } from '@/lib/services/secureSpotService';
import { refundCourseFeesForClass } from '@/lib/payments/courseFeeRefund';
import { isPayingStudentsError, payingStudentBlock, payingStudentsResponseBody } from '@/lib/server/classPayingStudents';

type Params = { params: Promise<{ groupId: string }> };

// POST /api/groups/[groupId]/archive — archive a group (tutor only)
export const dynamic = 'force-dynamic';

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const { groupId } = await params;
    const supabase = await getServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const service = getServiceClient();
    const actor = await resolveGroupActor({ groupId, userId: user.id, email: user.email });
    if (actor.notFound) {
      return NextResponse.json({ error: 'Group not found' }, { status: 404 });
    }
    if (!actor.authorized) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const now = new Date().toISOString();

    // Guard: a class with a paying student (subscription, payment in progress,
    // cash or one-time money for teaching not yet delivered) cannot be archived.
    // The database enforces this too (migration 344); asking first gives a clear message.
    const block = await payingStudentBlock(service, groupId, { refundsCourseFees: true });
    if (block.status === 'blocked') {
      return NextResponse.json(payingStudentsResponseBody(block), { status: 409 });
    }

    // Legacy guard, kept for databases without migration 344: active subscriptions.
    const { count: activeSubCount } = await service
      .from('group_enrollments')
      .select('id', { count: 'exact', head: true })
      .eq('group_id', groupId)
      .eq('enrollment_type', 'SUBSCRIPTION')
      // A paid crash-course place (billing_provider 'one_time') does NOT block
      // the archive: archiving a crash course is how a tutor cancels it, and
      // those students are refunded in full below. An open checkout still
      // blocks, so nobody can pay for a course that is being cancelled.
      .or(
        `and(status.in.(ACTIVE,GRACE,SUSPENDED),or(billing_provider.is.null,billing_provider.neq.one_time)),` +
        `and(status.eq.PENDING_PAYMENT,pending_payment_expires_at.gt.${now})`
      );

    if ((activeSubCount ?? 0) > 0) {
      return NextResponse.json(
        { error: 'Cannot archive a group with active subscriptions.', active_subscriptions: activeSubCount },
        { status: 409 }
      );
    }

    const { error } = await service
      .from('groups')
      .update({ archived_at: now, status: 'ARCHIVED', archived_reason: 'manual' })
      .eq('id', groupId);

    if (error) {
      if (isPayingStudentsError(error)) {
        return NextResponse.json(payingStudentsResponseBody({ students: Number(error.details) || 1 }), { status: 409 });
      }
      throw error;
    }

    // Refund anyone holding a secured spot: the class they paid to reserve is
    // no longer running.
    await refundSecuredSpotsForClass(service as any, groupId, 'class_archived');

    // A crash course cancelled before its end date: every paid place is
    // refunded in full and its held payout reversed (after the end date the
    // places are simply completed). lib/payments/courseFeeRefund.ts.
    const courseRefunds = await refundCourseFeesForClass(service as any, groupId);
    if (courseRefunds.refunded || courseRefunds.failed || courseRefunds.completed) {
      const { data: courseMembers } = await service
        .from('group_enrollments')
        .select('student_id')
        .eq('group_id', groupId)
        .eq('billing_provider', 'one_time')
        .in('status', ['CANCELLED', 'COMPLETED']);
      const ids = ((courseMembers ?? []) as Array<{ student_id: string }>).map((m) => m.student_id);
      if (ids.length) {
        await service
          .from('group_members')
          .update({ status: 'removed' })
          .eq('group_id', groupId)
          .in('user_id', ids);
      }
    }

    await service.from('group_activity_log').insert({
      group_id: groupId,
      tutor_id: user.id,
      action: 'manual_archived',
      details: { archived_at: now },
    });

    await auditAdminOverride(actor, 'class.archive');

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[POST /api/groups/[groupId]/archive]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
