// "Does this parent have a child who is really in this class?" — the one rule
// behind a parent seeing a class the way a student does.
//
// A parent may open the student's class view only for a class one of their
// linked children holds a seat in. The view is read-only: it has no Join, and
// the routes that hand out the class link (group GET, sessions GET,
// /meeting-link, …/join-link) all refuse anyone who is not the tutor or an
// enrolled student, which a parent never is. This file only grants READS of the
// class's own content (the stream, the venue address); it never grants the link.
//
// WHAT COUNTS AS A SEAT. Not "has a roster row": on a paid class a tutor's
// approval writes an 'approved' row that is only permission to pay (see the
// class page). So a child is in when the class is not archived AND either
//   - they hold a live subscription (group_enrollments ACTIVE | GRACE | SECURED
//     | SUSPENDED, not cancelled) — paid, or
//   - they are an approved/active member of a FREE class (price_monthly = 0).
// That matches viewer_membership.enrolled on /api/groups/[id], which is what the
// student's own page uses, so the parent and the child cannot disagree about
// whether the child is in.
//
// Service client only: these rows are RLS-scoped to the child.

import type { SupabaseClient } from '@supabase/supabase-js';

const LIVE_ENROLMENT = ['ACTIVE', 'GRACE', 'SECURED', 'SUSPENDED'];
const LIVE_MEMBER = ['approved', 'active'];

export type ChildInClass = {
  id: string;
  name: string;
  /** The seat the child holds, when the database records one (migration 242). */
  seatType: 'online' | 'physical' | null;
};

export async function parentChildrenInClass(
  admin: SupabaseClient,
  parentId: string,
  groupId: string
): Promise<ChildInClass[]> {
  const { data: links } = await admin.from('parent_child_links').select('child_id').eq('parent_id', parentId);
  const childIds = ((links ?? []) as Array<{ child_id: string }>).map((l) => l.child_id).filter(Boolean);
  if (childIds.length === 0) return [];

  const { data: group } = await admin
    .from('groups')
    .select('id, price_monthly, archived_at')
    .eq('id', groupId)
    .maybeSingle();
  if (!group || (group as any).archived_at) return [];
  const free = !(Number((group as any).price_monthly ?? 0) > 0);

  // seat_type arrives in migration 242; a database without it fails the whole
  // select, so fall back to the same query without it.
  let enrolRows: any[] | null = null;
  for (const cols of ['student_id, status, cancelled_at, seat_type', 'student_id, status, cancelled_at']) {
    const res = await admin
      .from('group_enrollments')
      .select(cols)
      .eq('group_id', groupId)
      .in('student_id', childIds)
      .in('status', LIVE_ENROLMENT);
    if (!res.error) {
      enrolRows = (res.data ?? []) as any[];
      break;
    }
  }

  const seatByChild = new Map<string, 'online' | 'physical' | null>();
  const inIds = new Set<string>();
  for (const e of enrolRows ?? []) {
    if (e.cancelled_at) continue;
    inIds.add(e.student_id);
    seatByChild.set(e.student_id, e.seat_type === 'physical' || e.seat_type === 'online' ? e.seat_type : null);
  }

  if (free) {
    const { data: members } = await admin
      .from('group_members')
      .select('user_id')
      .eq('group_id', groupId)
      .in('user_id', childIds)
      .in('status', LIVE_MEMBER);
    for (const m of (members ?? []) as Array<{ user_id: string }>) inIds.add(m.user_id);
  }
  if (inIds.size === 0) return [];

  const { data: profiles } = await admin
    .from('profiles')
    .select('id, full_name, display_name')
    .in('id', [...inIds]);
  return ((profiles ?? []) as Array<{ id: string; full_name: string | null; display_name: string | null }>)
    .map((p) => ({
      id: p.id,
      name: p.display_name || p.full_name || 'Your child',
      seatType: seatByChild.get(p.id) ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Whether `userId` is a parent with a child in the class. Cheap to ask for non-parents. */
export async function isParentOfEnrolledChild(
  admin: SupabaseClient,
  userId: string,
  groupId: string
): Promise<boolean> {
  const { data: profile } = await admin.from('profiles').select('role').eq('id', userId).maybeSingle();
  if ((profile as any)?.role !== 'parent') return false;
  return (await parentChildrenInClass(admin, userId, groupId)).length > 0;
}
