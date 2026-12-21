// Parent joins a group class ON BEHALF of a linked child. This is the group
// equivalent of the parent-1:1-booking path — it did not exist before (group
// join routes all assumed auth.uid() == the student). Authorization mirrors
// createParentBooking: verify parent_child_links, then write the child's
// membership via the service client. Runs the child schedule-conflict check.

import { NextRequest, NextResponse } from 'next/server';
import { ParentAccessError, requireParentContext, requireParentChild } from '@/lib/server/parentAccess';
import { trackForUser } from '@/lib/analytics/track';
import { PRODUCT_EVENTS } from '@/lib/analytics/events';
import { syncProfileNow } from '@/lib/customerio/sync';
import { hasAnyPrice, isPaidGroup } from '@/lib/payments/groupPricing';
import { holdsPlace } from '@/lib/services/groupMembership';
import { nextSessionLabel } from '@/lib/server/classJoinRequests';
import { notifyStudentEnrolledByParent } from '@/lib/server/classRequestNotify';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const { admin, parentProfile } = await requireParentContext();
    const body = (await request.json().catch(() => ({}))) as { childId?: string; groupId?: string };
    const childId = body.childId;
    const groupId = body.groupId;
    if (!childId || !groupId) return NextResponse.json({ error: 'Missing childId or groupId' }, { status: 400 });

    const child = await requireParentChild(parentProfile.id, childId); // 404 if not linked

    const { data: group } = await admin
      .from('groups')
      .select(
        'id, name, subject, tutor_id, require_join_requests, archived_at, pricing_model, price_monthly, price_per_session, price_per_course'
      )
      .eq('id', groupId)
      .maybeSingle();
    if (!group) return NextResponse.json({ error: 'Class not found' }, { status: 404 });
    if (group.archived_at) return NextResponse.json({ error: 'This class is no longer available' }, { status: 410 });

    // FREE CLASSES ONLY. A paid class belongs to
    // /api/parent/enroll-child/subscribe, which takes payment first and lets the
    // webhook write the membership once the money clears.
    //
    // This route writes group_members directly, so it must never see a paid
    // class: it originally selected neither price nor pricing_model, and a parent
    // pressing "Join for child" on a paid class got an APPROVED seat with no
    // charge raised. The guard stays even now that checkout exists, because the
    // defect was this route being able to grant a paid seat at all — a caller
    // pointing at the wrong endpoint should be refused, not quietly obeyed.
    //
    // What it must NOT do is refuse a free class. The old test also fired on
    // pricing_model === 'MONTHLY', which is set on every group and says nothing
    // about price — so every free class was answered "this class is paid". See
    // isPaidGroup: paid means the checkout could actually charge for it.
    if (hasAnyPrice(group)) {
      return NextResponse.json(
        {
          error: isPaidGroup(group)
            ? 'This class is paid. Use the subscribe flow so the class is paid for.'
            : 'This class has a price, so it cannot be joined for free.',
          reason: 'payment_required',
        },
        { status: 402 }
      );
    }

    // Already a member?
    const { data: existing } = await admin
      .from('group_members')
      .select('id, status')
      .eq('group_id', groupId)
      .eq('user_id', childId)
      .maybeSingle();
    // Both status vocabularies — a child who joined from their own account
    // carries 'active'/'pending_approval', which this test used to miss.
    if (existing && holdsPlace(existing.status)) {
      return NextResponse.json({ error: 'This child is already in this class.', status: existing.status }, { status: 409 });
    }

    // A schedule clash is a warning, not a refusal: the screen shows it before
    // the person confirms (/api/schedule-conflict, /api/parent/booking/check), and
    // the choice stays theirs.

    // Mirror the student self-join route (app/api/groups/[groupId]/members):
    // status is 'pending' when the class gates joins, else 'approved'. Only the
    // columns that actually exist on group_members (group_id, user_id, status).
    const memberStatus = group.require_join_requests ? 'pending' : 'approved';

    if (existing) {
      const { error } = await admin
        .from('group_members')
        .update({ status: memberStatus })
        .eq('id', existing.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    } else {
      const { error } = await admin
        .from('group_members')
        .insert({ group_id: groupId, user_id: childId, status: memberStatus });
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // The seat belongs to the CHILD, so the event is keyed to them — their
    // classes_joined_count is what the student ladder reads. `on_behalf_of`
    // carries the parent, whose own ladder branches on
    // child_classes_joined_count and must stop nagging them too. This route
    // refuses priced classes above, so the seat is always free here.
    await trackForUser(
      PRODUCT_EVENTS.CLASS_JOINED,
      {
        group_id: groupId,
        class_name: (group as any).name ?? null,
        tutor_id: group.tutor_id ?? null,
        tutor_name: null,
        joined_at: new Date().toISOString(),
        subject: (group as any).subject ?? null,
        membership: memberStatus === 'approved' ? 'enrolled' : 'pending',
        seat_source: 'parent_enrol',
        is_paid: false,
        on_behalf_of: parentProfile.id,
      },
      { userId: childId, dedupeKey: `join:${groupId}:${childId}` }
    );
    if (memberStatus === 'approved') {
      // Both profiles change: the child gains a class, and the parent's
      // child_classes_joined_count moves with it.
      await syncProfileNow(childId);
      await syncProfileNow(parentProfile.id);
    }

    // Notify the tutor (attributed to the parent acting for the child).
    const childName = child.display_name || child.full_name || 'A student';
    try {
      await admin.from('notifications').insert({
        user_id: group.tutor_id,
        type: 'new_class_member',
        title: memberStatus === 'pending' ? 'New join request' : 'New student joined',
        message: `${childName} (added by their parent) ${memberStatus === 'pending' ? 'requested to join' : 'joined'} your class.`,
        link: `/tutor/classes/${groupId}?tab=roster`,
      });
    } catch { /* non-critical */ }

    // And tell the STUDENT. They pressed nothing — a parent did this for them —
    // so without this the person who has to turn up finds out by opening the
    // app. Non-critical: a failed email must not undo an enrolment that worked.
    try {
      const [{ data: tutorRow }, { data: parentRow }] = await Promise.all([
        admin.from('profiles').select('full_name, display_name').eq('id', group.tutor_id).maybeSingle(),
        admin
          .from('profiles')
          .select('full_name, display_name')
          .eq('id', parentProfile.id)
          .maybeSingle(),
      ]);
      const nameOf = (r: { full_name: string | null; display_name: string | null } | null, fallback: string) =>
        r?.display_name || r?.full_name || fallback;

      await notifyStudentEnrolledByParent(admin, {
        studentId: childId,
        className: (group as { name?: string | null }).name ?? 'a class',
        groupId,
        tutorName: nameOf(tutorRow as never, 'your tutor'),
        parentName: nameOf(parentRow as never, 'Your parent'),
        scheduleLabel: await nextSessionLabel(admin, groupId),
        awaitingTutor: memberStatus === 'pending',
      });
    } catch (e) {
      console.error('[enroll-child] student notice failed:', e);
    }

    // The names travel back with the outcome so the confirmation can say who
    // was enrolled in what. The page knows the class, but not which child the
    // picker settled on — it holds an id — and "Your child is enrolled" is a
    // weaker sentence than their name in a household with two.
    return NextResponse.json({
      success: true,
      status: memberStatus,
      childName,
      className: (group as { name?: string | null }).name ?? null,
    });
  } catch (error) {
    if (error instanceof ParentAccessError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
