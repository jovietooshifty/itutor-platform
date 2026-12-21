// GET  /api/tutor/feedback/attendance?studentId=<id>[&classId=<groupId|1:1>]
// POST /api/tutor/feedback/attendance  { studentId, marks: [{ occurrenceType, occurrenceId, status }] }
//
// The attendance step of the feedback sheet (owner, 13 Dec 2026): before a
// tutor sends feedback they see "This is <name>'s attendance recorded through
// iTutor" — one row per finished session, derived from the student's own Join
// clicks — and can correct a row (Present / Late / Absent) when the record is
// wrong. The feedback POST then freezes the corrected snapshot.
//
// THE SOURCE IS THE SAME ONE EVERYTHING ELSE READS. Outcomes come from
// buildAttendanceOutcomes (lib/server/attendance), which is what
// buildAttendanceSnapshot — and so the feedback report, the Clients row and the
// parent's view — already uses. Nothing here invents a second definition.
//
// THE WRITE IS THE REGISTER'S WRITE. A correction is an upsert on
// session_attendance_log's natural key with marked_by/marked_at set, exactly
// like the class register (POST /api/groups/[groupId]/occurrences/[id]/attendance).
// `joined_at` is never sent, so a tutor's mark cannot overwrite the student's
// own click time on an existing row.
//
// SCOPE. A tutor can only read or mark:
//   - 1:1 sessions where sessions.tutor_id = them AND student_id = the student;
//   - occurrences of a group class they run (groups.tutor_id = them) that the
//     student is enrolled in or a member of.
// Every occurrence id in a POST is re-checked server-side; the body is never
// trusted for anything but the ids it names.

import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { buildAttendanceOutcomes, type OccurrenceInput } from '@/lib/server/attendance';

export const dynamic = 'force-dynamic';

const MARKS = ['attended', 'late', 'absent'] as const;
type Mark = (typeof MARKS)[number];

/** Enough history for a monthly update without paging. */
const MAX_ROWS = 40;

type OccurrenceMeta = OccurrenceInput & { classId: string; className: string };

async function requireTutor() {
  const server = await getServerClient();
  const {
    data: { user },
  } = await server.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const;
  return { userId: user.id, admin: getServiceClient() } as const;
}

/**
 * Every finished occurrence this tutor ran that the student was on, newest
 * first. `classId` narrows to one group ('1:1' for private sessions).
 */
async function loadOccurrences(
  admin: SupabaseClient,
  tutorId: string,
  studentId: string,
  classId: string | null,
  limit: number = MAX_ROWS
): Promise<OccurrenceMeta[]> {
  const nowIso = new Date().toISOString();
  const out: OccurrenceMeta[] = [];

  if (!classId || classId === '1:1') {
    const { data: sessions } = await admin
      .from('sessions')
      .select('id, scheduled_start_at, scheduled_end_at, cancelled_at')
      .eq('student_id', studentId)
      .eq('tutor_id', tutorId)
      .lt('scheduled_start_at', nowIso)
      .order('scheduled_start_at', { ascending: false })
      .limit(limit);
    for (const s of (sessions ?? []) as unknown as Array<{
      id: string;
      scheduled_start_at: string;
      scheduled_end_at: string | null;
      cancelled_at: string | null;
    }>) {
      out.push({
        occurrenceType: 'session',
        occurrenceId: s.id,
        scheduledStart: s.scheduled_start_at,
        scheduledEnd: s.scheduled_end_at,
        cancelled: Boolean(s.cancelled_at),
        classId: '1:1',
        className: '1:1 session',
      });
    }
  }

  if (classId !== '1:1') {
    let groupQuery = admin.from('groups').select('id, name').eq('tutor_id', tutorId).limit(200);
    if (classId) groupQuery = groupQuery.eq('id', classId);
    const { data: groups } = await groupQuery;
    const groupRows = (groups ?? []) as unknown as Array<{ id: string; name: string | null }>;
    const groupIds = groupRows.map((g) => g.id);

    if (groupIds.length > 0) {
      const [{ data: enrolments }, { data: members }] = await Promise.all([
        admin.from('group_enrollments').select('group_id').eq('student_id', studentId).in('group_id', groupIds),
        admin.from('group_members').select('group_id').eq('user_id', studentId).in('group_id', groupIds),
      ]);
      const childGroupIds = Array.from(
        new Set(
          [
            ...((enrolments ?? []) as unknown as Array<{ group_id: string }>),
            ...((members ?? []) as unknown as Array<{ group_id: string }>),
          ].map((r) => r.group_id)
        )
      );

      if (childGroupIds.length > 0) {
        const nameOf = new Map(groupRows.map((g) => [g.id, g.name ?? 'Group class']));
        const { data: gsRows } = await admin
          .from('group_sessions')
          .select('id, group_id')
          .in('group_id', childGroupIds);
        const gs = (gsRows ?? []) as unknown as Array<{ id: string; group_id: string }>;
        const groupOfSession = new Map(gs.map((g) => [g.id, g.group_id]));

        if (gs.length > 0) {
          const { data: occ } = await admin
            .from('group_session_occurrences')
            .select('id, group_session_id, scheduled_start_at, scheduled_end_at, cancelled_at')
            .in('group_session_id', gs.map((g) => g.id))
            .lt('scheduled_start_at', nowIso)
            .order('scheduled_start_at', { ascending: false })
            .limit(limit);
          for (const o of (occ ?? []) as unknown as Array<{
            id: string;
            group_session_id: string;
            scheduled_start_at: string;
            scheduled_end_at: string | null;
            cancelled_at: string | null;
          }>) {
            const gid = groupOfSession.get(o.group_session_id) ?? '';
            out.push({
              occurrenceType: 'group_occurrence',
              occurrenceId: o.id,
              scheduledStart: o.scheduled_start_at,
              scheduledEnd: o.scheduled_end_at,
              cancelled: Boolean(o.cancelled_at),
              classId: gid,
              className: nameOf.get(gid) ?? 'Group class',
            });
          }
        }
      }
    }
  }

  return out
    .sort((a, b) => new Date(b.scheduledStart).getTime() - new Date(a.scheduledStart).getTime())
    .slice(0, limit);
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireTutor();
    if ('error' in auth) return auth.error;
    const { admin, userId } = auth;

    const studentId = request.nextUrl.searchParams.get('studentId');
    const classIdRaw = request.nextUrl.searchParams.get('classId');
    const classId = classIdRaw && classIdRaw !== 'all' ? classIdRaw : null;
    if (!studentId) return NextResponse.json({ error: 'studentId is required' }, { status: 400 });

    const occurrences = await loadOccurrences(admin, userId, studentId, classId);
    const outcomes = await buildAttendanceOutcomes(admin, { studentId, occurrences });
    const meta = new Map(occurrences.map((o) => [`${o.occurrenceType}:${o.occurrenceId}`, o]));

    // Which rows a tutor already corrected, so the sheet can say so.
    const ids = outcomes.map((o) => o.occurrenceId);
    const markedKeys = new Set<string>();
    if (ids.length > 0) {
      const { data: marked, error: markedErr } = await admin
        .from('session_attendance_log')
        .select('occurrence_type, occurrence_id, marked_by')
        .eq('student_id', studentId)
        .in('occurrence_id', ids)
        .not('marked_by', 'is', null);
      if (!markedErr) {
        for (const r of (marked ?? []) as unknown as Array<{ occurrence_type: string; occurrence_id: string }>) {
          markedKeys.add(`${r.occurrence_type}:${r.occurrence_id}`);
        }
      }
    }

    const rows = outcomes.map((o) => {
      const key = `${o.occurrenceType}:${o.occurrenceId}`;
      const m = meta.get(key);
      return {
        occurrenceType: o.occurrenceType,
        occurrenceId: o.occurrenceId,
        classId: m?.classId ?? null,
        className: m?.className ?? 'Class',
        startsAt: o.scheduledStart,
        // 'excluded' = the tutor never joined either, so it counts for nothing.
        outcome: o.outcome,
        lateMinutes: o.lateMinutes,
        editable: o.outcome !== 'cancelled',
        corrected: markedKeys.has(key),
      };
    });

    return NextResponse.json({ rows });
  } catch (err) {
    console.error('[GET /api/tutor/feedback/attendance]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireTutor();
    if ('error' in auth) return auth.error;
    const { admin, userId } = auth;

    const body = (await request.json().catch(() => null)) as {
      studentId?: string;
      marks?: Array<{ occurrenceType?: string; occurrenceId?: string; status?: string }>;
    } | null;
    const studentId = typeof body?.studentId === 'string' ? body.studentId : null;
    const marks = Array.isArray(body?.marks) ? body!.marks : [];
    if (!studentId) return NextResponse.json({ error: 'studentId is required' }, { status: 400 });
    if (marks.length === 0) return NextResponse.json({ saved: 0 });
    if (marks.length > MAX_ROWS) return NextResponse.json({ error: 'Too many marks' }, { status: 400 });

    // Re-derive what this tutor may mark for this student and accept only those.
    // A wider window than the GET's, so a row shown under one class filter is
    // never refused for falling outside the newest-40 across all classes.
    const allowed = await loadOccurrences(admin, userId, studentId, null, 400);
    const allowedByKey = new Map(allowed.map((o) => [`${o.occurrenceType}:${o.occurrenceId}`, o]));

    const nowIso = new Date().toISOString();
    const rows: Array<Record<string, unknown>> = [];
    for (const m of marks) {
      if (!m || !MARKS.includes(m.status as Mark)) continue;
      const key = `${m.occurrenceType}:${m.occurrenceId}`;
      const occ = allowedByKey.get(key);
      if (!occ || occ.cancelled) continue;
      rows.push({
        student_id: studentId,
        occurrence_type: occ.occurrenceType,
        occurrence_id: occ.occurrenceId,
        group_id: occ.occurrenceType === 'group_occurrence' ? occ.classId : null,
        status: m.status,
        marked_by: userId,
        marked_at: nowIso,
      });
    }

    if (rows.length === 0) return NextResponse.json({ error: 'No valid marks' }, { status: 400 });

    const { error } = await admin
      .from('session_attendance_log')
      .upsert(rows, { onConflict: 'student_id,occurrence_type,occurrence_id' });
    if (error) {
      console.error('[POST /api/tutor/feedback/attendance] save failed:', error.message);
      return NextResponse.json({ error: 'Could not save attendance' }, { status: 500 });
    }

    return NextResponse.json({ saved: rows.length });
  } catch (err) {
    console.error('[POST /api/tutor/feedback/attendance]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
