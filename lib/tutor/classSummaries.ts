/**
 * One tutor's classes, summarised the way the new tutor UI shows them
 * (Home's "Your classes", the Classes list m08/d02).
 *
 * Runs on the SERVICE client, which bypasses RLS. Every query is scoped to the
 * tutor's own group ids, which come from `groups.tutor_id = tutorId`; the
 * caller must pass the authenticated user's id, never one from the request.
 *
 * Status is derived, not stored. `groups.status` only knows PUBLISHED / DRAFT /
 * ARCHIVED, so:
 *   - draft   — status DRAFT on a PUBLIC class. A private class is stored as
 *               DRAFT by the Settings save and is in fact running
 *               (isEnrollableStatus), so it is not a draft here.
 *   - paused  — a tutor break covers today: the class's own window
 *               (`groups.paused_from/paused_until`, migration 281, written by
 *               Pause class) or `group_enrollments.pause_reason = 'tutor_break'`
 *               (what /api/tutor/pause-all writes). An announced break that
 *               has not started yet is reported in `pause` with active=false.
 *               A break that is booked but not started also reads as paused
 *               when it has taken every upcoming session (they are cancelled
 *               for the break), instead of 'fix' ("No upcoming session").
 *   - fix     — published, no upcoming uncancelled occurrence AND no break.
 *               Families could pay for a class that isn't running.
 *   - full    — published, upcoming, every seat taken
 *   - live    — published, upcoming, seats left (or no cap)
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { sessionPatternsToDisplay } from '@/lib/utils/scheduleFormat';
import { classBreakState } from '@/lib/classes/classBreak';
import { isEnrollableStatus } from '@/lib/payments/groupPricing';

/** Enrolments that count as a student actually in the class. */
export const SEATED_STATES = ['ACTIVE', 'SECURED', 'GRACE', 'COMPLETED'];

/**
 * Memberships that count as a student in the class. A student the tutor adds
 * by username or email (POST /api/groups/[id]/invite) gets an approved
 * group_members row and NO enrolment, so counting enrolments alone left them
 * out of every count while the class page's roster showed them (Liam, 6 Dec
 * 2026). The same two statuses the roster counts.
 */
export const MEMBER_STATES = ['approved', 'active'];

const NONE = ['00000000-0000-0000-0000-000000000000'];

export type ClassState = 'live' | 'full' | 'fix' | 'draft' | 'paused';

export interface ClassSummary {
  id: string;
  name: string;
  subject: string | null;
  /** groups.form_level, raw (format with formatLevel). */
  level: string | null;
  /** The tutor's uploaded banner, or null for the subject-colour cover. */
  coverImage: string | null;
  /** Raw `groups.status`. */
  status: string | null;
  state: ClassState;
  visibility: 'public' | 'private';
  /** "Mon, Wed & Fri · 4:30 PM", or null with no pattern. */
  schedule: string | null;
  /** Start of the next uncancelled occurrence. */
  nextStart: string | null;
  hasUpcoming: boolean;
  students: number;
  seats: number | null;
  price: number;
  priceUnit: 'month' | 'session' | null;
  /** A tutor break that is on now or booked for later. */
  pause: { start: string | null; end: string | null; active: boolean } | null;
  /** When the class's last break ended, if within the last 14 days ("back from a break"). */
  breakEndedAt?: string | null;
  createdAt: string;
}

export interface TutorClassData {
  groups: any[];
  groupIds: string[];
  /** `groupIds`, or a never-matching uuid so `.in()` stays valid. */
  ids: string[];
  patterns: any[];
  /** Upcoming uncancelled occurrences, soonest first, with session.group_id. */
  upcoming: any[];
  nextByGroup: Map<string, any>;
  enrolments: any[];
  seated: any[];
  /** Distinct students per class: seated enrolments plus approved members. */
  seatsByGroup: Map<string, number>;
  /** Every distinct student across the tutor's classes, on the same rule. */
  studentIds: Set<string>;
  summaries: ClassSummary[];
}

export async function loadTutorClasses(
  db: SupabaseClient,
  tutorId: string,
  now: Date = new Date(),
  opts: { enrolmentSelect?: string } = {}
): Promise<TutorClassData> {
  const nowIso = now.toISOString();

  const { data: groupRows } = await db
    .from('groups')
    .select('id, name, subject, form_level, cover_image, status, visibility, price_monthly, price_per_session, max_students, created_at')
    .eq('tutor_id', tutorId)
    .is('archived_at', null)
    .order('created_at', { ascending: false });
  const groups = (groupRows ?? []).filter((g: any) => g.status !== 'ARCHIVED');
  const groupIds = groups.map((g: any) => g.id as string);
  const ids = groupIds.length ? groupIds : NONE;

  const [{ data: patterns }, { data: upcoming }, { data: enrolRows }, { data: memberRows }] = await Promise.all([
    db
      .from('group_sessions')
      .select('id, group_id, title, recurrence_type, recurrence_days, start_time, duration_minutes, starts_on, ends_on')
      .in('group_id', ids),
    db
      .from('group_session_occurrences')
      .select('id, scheduled_start_at, scheduled_end_at, session:group_sessions!inner(group_id, title)')
      .in('session.group_id', ids)
      .is('cancelled_at', null)
      .gte('scheduled_end_at', nowIso)
      .order('scheduled_start_at', { ascending: true })
      .limit(500),
    db
      .from('group_enrollments')
      .select(
        opts.enrolmentSelect ??
          'id, group_id, student_id, status, enrolled_at, plan_price_ttd, pause_reason, pause_start, pause_end, paused_at'
      )
      .in('group_id', ids),
    db.from('group_members').select('group_id, user_id').in('group_id', ids).in('status', MEMBER_STATES),
  ]);

  const nextByGroup = new Map<string, any>();
  for (const o of upcoming ?? []) {
    const gid = (o as any).session?.group_id;
    if (gid && !nextByGroup.has(gid)) nextByGroup.set(gid, o);
  }
  // The shared read stops at 500 rows. A tutor with a busy class (a daily
  // series generated months ahead) could fill it before another class's first
  // session, and that class then read "No upcoming session" on Home while its
  // own Sessions tab listed dozens (Dec 2026). Look those up one by one.
  if ((upcoming ?? []).length >= 500) {
    const missing = groupIds.filter((gid) => !nextByGroup.has(gid));
    const found = await Promise.all(
      missing.map((gid) =>
        db
          .from('group_session_occurrences')
          .select('id, scheduled_start_at, scheduled_end_at, session:group_sessions!inner(group_id, title)')
          .eq('session.group_id', gid)
          .is('cancelled_at', null)
          .gte('scheduled_end_at', nowIso)
          .order('scheduled_start_at', { ascending: true })
          .limit(1)
          .then(({ data }) => (data ?? [])[0] ?? null)
      )
    );
    missing.forEach((gid, i) => {
      if (found[i]) nextByGroup.set(gid, found[i]);
    });
  }

  const enrolments = (enrolRows ?? []) as any[];
  const seated = enrolments.filter((e) => SEATED_STATES.includes(e.status));
  // One student counts once per class, whether they arrived by paying, by an
  // approved request, or by the tutor adding them.
  const studentsByGroup = new Map<string, Set<string>>();
  const addStudent = (groupId: string, studentId: string | null | undefined) => {
    if (!groupId || !studentId) return;
    let set = studentsByGroup.get(groupId);
    if (!set) studentsByGroup.set(groupId, (set = new Set()));
    set.add(studentId);
  };
  for (const e of seated) addStudent(e.group_id, e.student_id);
  for (const m of (memberRows ?? []) as Array<{ group_id: string; user_id: string | null }>) addStudent(m.group_id, m.user_id);
  const seatsByGroup = new Map<string, number>();
  const studentIds = new Set<string>();
  for (const [gid, set] of studentsByGroup) {
    seatsByGroup.set(gid, set.size);
    for (const sid of set) studentIds.add(sid);
  }

  // One break window per class. pause-all writes the same window on every
  // enrolment of a class, so the first row found stands for the class.
  const pauseByGroup = new Map<string, ClassSummary['pause']>();
  for (const e of enrolments) {
    if (e.pause_reason !== 'tutor_break' || pauseByGroup.has(e.group_id)) continue;
    const ended = e.pause_end && e.pause_end <= nowIso;
    if (ended) continue;
    const started = Boolean(e.paused_at) || (e.pause_start != null && e.pause_start <= nowIso);
    pauseByGroup.set(e.group_id, { start: e.pause_start ?? null, end: e.pause_end ?? null, active: started });
  }

  // The class's own break record (migration 281; enrolment_closed_until from
  // 228). Read on its own and tiered, so a schema without the newer columns
  // degrades to the enrolment-based break above instead of losing the list.
  const breakEndedByGroup = new Map<string, string>();
  const RECENT_MS = 14 * 86_400_000;
  for (const cols of ['id, paused_from, paused_until, enrolment_closed_until', 'id, enrolment_closed_until']) {
    const { data, error } = await db.from('groups').select(cols).in('id', ids);
    if (error) continue;
    for (const row of (data ?? []) as any[]) {
      // A break that ended lately: the class says it is back, rather than the
      // "paused" line silently disappearing with nothing in its place.
      const endedAt: string | null = row.paused_until ?? null;
      if (endedAt) {
        const t = new Date(endedAt).getTime();
        if (Number.isFinite(t) && t <= now.getTime() && now.getTime() - t <= RECENT_MS) breakEndedByGroup.set(row.id, endedAt);
      }
      const b = classBreakState(row, now);
      if (b.state === 'none') continue;
      const existing = pauseByGroup.get(row.id);
      pauseByGroup.set(row.id, {
        start: existing?.start ?? b.from,
        end: b.until ?? existing?.end ?? null,
        active: Boolean(existing?.active) || b.state === 'active',
      });
    }
    break;
  }

  const summaries: ClassSummary[] = groups.map((g: any) => {
    const students = seatsByGroup.get(g.id) ?? 0;
    const seats = g.max_students ?? null;
    const next = nextByGroup.get(g.id);
    const pause = pauseByGroup.get(g.id) ?? null;
    let state: ClassState;
    if (g.status === 'DRAFT' && !isEnrollableStatus(g)) state = 'draft';
    else if (pause?.active) state = 'paused';
    // Booked break that has taken every upcoming session: on a break in all
    // but the date, and certainly not "missing a session".
    else if (pause && !next) state = 'paused';
    else if (!next) state = 'fix';
    else if (seats && students >= seats) state = 'full';
    else state = 'live';
    return {
      id: g.id,
      name: g.name || 'Untitled class',
      subject: g.subject ?? null,
      level: g.form_level ?? null,
      coverImage: g.cover_image ?? null,
      status: g.status ?? null,
      state,
      visibility: g.visibility === 'private' ? 'private' : 'public',
      schedule:
        sessionPatternsToDisplay(
          (patterns ?? []).filter((p: any) => p.group_id === g.id),
          { now }
        ) ?? null,
      nextStart: next?.scheduled_start_at ?? null,
      hasUpcoming: Boolean(next),
      students,
      seats,
      price: Number(g.price_monthly ?? g.price_per_session ?? 0),
      priceUnit: g.price_monthly != null ? 'month' : g.price_per_session != null ? 'session' : null,
      pause,
      breakEndedAt: pause ? null : breakEndedByGroup.get(g.id) ?? null,
      createdAt: g.created_at,
    };
  });

  return {
    groups,
    groupIds,
    ids,
    patterns: patterns ?? [],
    upcoming: upcoming ?? [],
    nextByGroup,
    enrolments,
    seated,
    seatsByGroup,
    studentIds,
    summaries,
  };
}
