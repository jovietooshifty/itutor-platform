// Child-side schedule conflict check. Given a studentId (the child) and a
// proposed [start, end) window, returns the first overlapping commitment on
// THAT student's own schedule — across 1:1 sessions and enrolled group
// occurrences — or null. This is intentionally NOT about tutor over-booking.
//
// Overlap test: existing.start < proposed.end AND existing.end > proposed.start.

import { getServiceClient } from '@/lib/supabase/server';

type ServiceClient = ReturnType<typeof getServiceClient>;

export type ScheduleConflict = { type: 'one_on_one' | 'group'; label: string; start: string; end: string };

export async function findChildScheduleConflict(
  admin: ServiceClient,
  studentId: string,
  startISO: string,
  endISO: string,
  // A class cannot clash with itself. When the proposed window came FROM a
  // group the child is already in, that group's own occurrences must be left
  // out — otherwise the check reports the class against itself and reads as
  // "pick a different slot" when the truth is "you are already enrolled".
  opts?: { excludeGroupId?: string | null }
): Promise<ScheduleConflict | null> {
  // 1) Existing 1:1 scheduled sessions (non-cancelled)
  const { data: sessions } = await admin
    .from('sessions')
    .select('id, scheduled_start_at, scheduled_end_at')
    .eq('student_id', studentId)
    .is('cancelled_at', null)
    .lt('scheduled_start_at', endISO)
    .gt('scheduled_end_at', startISO)
    .limit(1);
  if (sessions && sessions.length) {
    const s = sessions[0];
    return { type: 'one_on_one', label: 'a 1:1 session', start: s.scheduled_start_at, end: s.scheduled_end_at };
  }

  // 2) Group occurrences for the child's enrolled groups.
  //    Join: memberships → groups → group_sessions → group_session_occurrences.
  const allGroupIds = await childGroupIds(admin, studentId);
  const groupIds = opts?.excludeGroupId
    ? allGroupIds.filter((id) => id !== opts.excludeGroupId)
    : allGroupIds;
  if (groupIds.length === 0) return null;

  const { data: gs } = await admin.from('group_sessions').select('id, group_id').in('group_id', groupIds);
  const sessionIds = (gs ?? []).map((g) => g.id);
  if (sessionIds.length === 0) return null;
  const groupOfSession = new Map((gs ?? []).map((g) => [g.id, g.group_id]));

  const { data: occ } = await admin
    .from('group_session_occurrences')
    .select('id, group_session_id, scheduled_start_at, scheduled_end_at')
    .in('group_session_id', sessionIds)
    .is('cancelled_at', null)
    .lt('scheduled_start_at', endISO)
    .gt('scheduled_end_at', startISO)
    .limit(1);
  if (occ && occ.length) {
    const o = occ[0];
    const gId = groupOfSession.get(o.group_session_id);
    let label = 'a group class';
    if (gId) {
      const { data: g } = await admin.from('groups').select('name').eq('id', gId).maybeSingle();
      if (g?.name) label = g.name;
    }
    return { type: 'group', label, start: o.scheduled_start_at, end: o.scheduled_end_at };
  }

  return null;
}

// Conflict check for ENROLLING in a (recurring) group: does ANY of the group's
// upcoming occurrences overlap the child's existing busy windows? Returns the
// first clash — as the EXISTING commitment (its label AND its own start/end),
// so the message names the other class at the time that class meets. Bounded
// to the next N occurrences.
export async function findGroupEnrollmentConflict(
  admin: ServiceClient,
  studentId: string,
  groupId: string
): Promise<ScheduleConflict | null> {
  const nowISO = new Date().toISOString();
  const { data: gs } = await admin.from('group_sessions').select('id').eq('group_id', groupId);
  const gsIds = (gs ?? []).map((g: any) => g.id);
  if (!gsIds.length) return null;
  const { data: groupOccs } = await admin
    .from('group_session_occurrences')
    .select('scheduled_start_at, scheduled_end_at')
    .in('group_session_id', gsIds)
    .is('cancelled_at', null)
    .gte('scheduled_start_at', nowISO)
    .order('scheduled_start_at', { ascending: true })
    .limit(30);
  if (!groupOccs?.length) return null;

  // Exclude the class being joined. A SECURED student is already on this
  // roster with status 'approved', so without this the class is matched
  // against its own occurrences and every attempt to continue is refused
  // with "that time clashes with <this very class>".
  const busy = await childBusyWindows(admin, studentId, nowISO, groupId);
  for (const occ of groupOccs) {
    for (const b of busy) {
      if (b.start < occ.scheduled_end_at && occ.scheduled_start_at < b.end) {
        return { type: b.type, label: b.label, start: b.start, end: b.end };
      }
    }
  }
  return null;
}

type Busy = { start: string; end: string; type: 'one_on_one' | 'group'; label: string };

async function childBusyWindows(
  admin: ServiceClient,
  studentId: string,
  fromISO: string,
  excludeGroupId?: string | null
): Promise<Busy[]> {
  const out: Busy[] = [];
  const { data: sessions } = await admin
    .from('sessions')
    .select('scheduled_start_at, scheduled_end_at')
    .eq('student_id', studentId)
    .is('cancelled_at', null)
    .gte('scheduled_start_at', fromISO)
    .limit(200);
  (sessions ?? []).forEach((s: any) => out.push({ start: s.scheduled_start_at, end: s.scheduled_end_at, type: 'one_on_one', label: 'a 1:1 session' }));

  const groupIds = (await childGroupIds(admin, studentId)).filter((id) => id !== excludeGroupId);
  if (groupIds.length) {
    const [{ data: gsRows }, { data: groups }] = await Promise.all([
      admin.from('group_sessions').select('id, group_id').in('group_id', groupIds),
      admin.from('groups').select('id, name').in('id', groupIds),
    ]);
    const groupName = new Map((groups ?? []).map((g: any) => [g.id, g.name]));
    const groupOfSession = new Map((gsRows ?? []).map((g: any) => [g.id, g.group_id]));
    const gsIds = (gsRows ?? []).map((g: any) => g.id);
    if (gsIds.length) {
      const { data: occ } = await admin
        .from('group_session_occurrences')
        .select('group_session_id, scheduled_start_at, scheduled_end_at')
        .in('group_session_id', gsIds)
        .is('cancelled_at', null)
        .gte('scheduled_start_at', fromISO)
        .limit(300);
      (occ ?? []).forEach((o: any) => {
        const gId = groupOfSession.get(o.group_session_id);
        out.push({ start: o.scheduled_start_at, end: o.scheduled_end_at, type: 'group', label: (gId && groupName.get(gId)) || 'a group class' });
      });
    }
  }
  return out;
}

async function childGroupIds(admin: ServiceClient, studentId: string): Promise<string[]> {
  const [{ data: mems }, { data: enrolls }] = await Promise.all([
    admin.from('group_members').select('group_id').eq('user_id', studentId).in('status', ['approved', 'active']),
    admin.from('group_enrollments').select('group_id').eq('student_id', studentId).in('status', ['ACTIVE', 'GRACE']),
  ]);
  const ids = new Set<string>();
  (mems ?? []).forEach((m: any) => m.group_id && ids.add(m.group_id));
  (enrolls ?? []).forEach((e: any) => e.group_id && ids.add(e.group_id));
  return [...ids];
}

// Human-readable heads-up for a schedule clash. A clash WARNS; it never blocks
// a booking or an enrolment, so this reads as information, not a refusal.
// `self` is the student looking at their own screen ("your schedule"); the
// default is a parent reading about their child.
//
// TIME ZONE: always Trinidad wall-clock. The old message formatted with the
// server's zone (UTC on Vercel), so a 4:00 PM class read "8:00 PM" (owner,
// 13 Dec). groups.timezone is NOT used on purpose: it reads 'UTC' on every
// row and is wrong; the occurrence generator writes Trinidad times.
export function conflictMessage(c: ScheduleConflict, opts?: { self?: boolean }): string {
  const when = new Date(c.start).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/Port_of_Spain',
  });
  const whose = opts?.self ? 'your schedule' : "this student's schedule";
  return `This overlaps with ${c.label} already on ${whose} (${when}). You can still go ahead.`;
}
