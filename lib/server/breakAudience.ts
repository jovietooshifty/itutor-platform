/**
 * Who a class break has to be announced to, beyond the paying families.
 *
 * fanOutPauseNotice (tutorPauseNotify.ts) tells the households that hold a
 * billable ACTIVE/GRACE enrolment, because their message is about billing.
 * That is not everyone in a class: a FREE class has approved members and no
 * enrolment rows at all, a secure-spot place is SECURED, a lapsed payer is
 * SUSPENDED. Before this existed those people were never told a break had been
 * scheduled (Dec 2026: 4 approved members of a free class heard nothing).
 *
 * The audience is every approved/active member and every SECURED / ACTIVE /
 * GRACE / SUSPENDED enrolment, plus each student's linked parents, minus the
 * students whose households fanOutPauseNotice already covers (a billable
 * enrolment carrying the break). Read-only; the client is a parameter so it can
 * be exercised against any database.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

export type BreakRecipient = {
  id: string;
  email: string | null;
  name: string | null;
  isParent: boolean;
  /** The student this person is being told about (for per-child mutes). */
  studentId: string;
};

const ROSTER_ENROLMENT_STATUSES = ['SECURED', 'ACTIVE', 'GRACE', 'SUSPENDED'];
const BILLED_STATUSES = ['ACTIVE', 'GRACE'];

export async function resolveBreakRoster(
  admin: SupabaseClient,
  groupId: string
): Promise<{ recipients: BreakRecipient[]; students: number }> {
  const studentIds = new Set<string>();

  const { data: members } = await admin
    .from('group_members')
    .select('user_id')
    .eq('group_id', groupId)
    .in('status', ['approved', 'active']);
  for (const m of (members ?? []) as Array<{ user_id: string | null }>) if (m.user_id) studentIds.add(m.user_id);

  const { data: enrolments } = await admin
    .from('group_enrollments')
    .select('student_id')
    .eq('group_id', groupId)
    .in('status', ROSTER_ENROLMENT_STATUSES)
    .is('cancelled_at', null);
  for (const e of (enrolments ?? []) as Array<{ student_id: string | null }>) if (e.student_id) studentIds.add(e.student_id);

  // Households fanOutPauseNotice already tells: a billable enrolment carrying the break.
  const { data: billed } = await admin
    .from('group_enrollments')
    .select('student_id')
    .eq('group_id', groupId)
    .eq('pause_reason', 'tutor_break')
    .in('status', BILLED_STATUSES)
    .is('cancelled_at', null);
  for (const b of (billed ?? []) as Array<{ student_id: string | null }>) if (b.student_id) studentIds.delete(b.student_id);

  const ids = [...studentIds];
  if (ids.length === 0) return { recipients: [], students: 0 };

  const { data: links } = await admin.from('parent_child_links').select('parent_id, child_id').in('child_id', ids);
  const parentsOf = new Map<string, string[]>();
  for (const l of (links ?? []) as Array<{ parent_id: string | null; child_id: string | null }>) {
    if (!l.parent_id || !l.child_id) continue;
    parentsOf.set(l.child_id, [...(parentsOf.get(l.child_id) ?? []), l.parent_id]);
  }

  const everyone = [...new Set([...ids, ...[...parentsOf.values()].flat()])];
  const { data: people } = await admin
    .from('profiles')
    .select('id, email, full_name, display_name')
    .in('id', everyone);
  const byId = new Map(
    ((people ?? []) as Array<{ id: string; email: string | null; full_name: string | null; display_name: string | null }>).map(
      (p) => [p.id, p]
    )
  );

  const seen = new Set<string>();
  const recipients: BreakRecipient[] = [];
  const add = (id: string, isParent: boolean, studentId: string) => {
    if (seen.has(id)) return;
    const p = byId.get(id);
    if (!p) return;
    seen.add(id);
    recipients.push({ id, email: p.email ?? null, name: p.display_name || p.full_name || null, isParent, studentId });
  };
  for (const sid of ids) {
    add(sid, false, sid);
    for (const pid of parentsOf.get(sid) ?? []) add(pid, true, sid);
  }
  return { recipients, students: ids.length };
}
