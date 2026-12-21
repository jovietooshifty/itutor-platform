// GET /api/parent/classes/[groupId] — which of this parent's children are in the
// class, and how each has attended.
//
// It is the gate for the parent's copy of the student's class page: the page
// shows that view only when `children` is not empty, and otherwise keeps the
// browse-and-enrol view. It answers 200 with an empty list rather than 403, so
// "no child in this class" is an ordinary state the page branches on, not an
// error it has to catch.
//
// Attendance is for the occurrences that have already settled, per child, from
// the same helper every other parent surface uses (buildAttendanceOutcomes), so
// the class page cannot contradict the child page about whether a session was
// missed. A tutor-absent session comes back excluded and is simply left out.

import { NextRequest, NextResponse } from 'next/server';
import { ParentAccessError, requireParentContext } from '@/lib/server/parentAccess';
import { parentChildrenInClass } from '@/lib/server/parentClassAccess';
import { buildAttendanceOutcomes } from '@/lib/server/attendance';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ groupId: string }> };
type Shown = 'attended' | 'late' | 'missed';

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { admin, parentProfile } = await requireParentContext();
    const { groupId } = await params;

    const children = await parentChildrenInClass(admin, parentProfile.id, groupId);
    if (children.length === 0) return NextResponse.json({ children: [], attendance: {} });

    const nowIso = new Date().toISOString();
    const { data: sessions } = await admin.from('group_sessions').select('id').eq('group_id', groupId);
    const sessionIds = ((sessions ?? []) as Array<{ id: string }>).map((s) => s.id);

    const attendance: Record<string, Record<string, Shown>> = {};
    if (sessionIds.length) {
      const { data: occ } = await admin
        .from('group_session_occurrences')
        .select('id, scheduled_start_at, scheduled_end_at, cancelled_at')
        .in('group_session_id', sessionIds)
        .lt('scheduled_start_at', nowIso)
        .order('scheduled_start_at', { ascending: false })
        .limit(60);

      const occurrences = ((occ ?? []) as any[]).map((o) => ({
        occurrenceType: 'group_occurrence' as const,
        occurrenceId: o.id as string,
        scheduledStart: o.scheduled_start_at as string,
        scheduledEnd: (o.scheduled_end_at as string | null) ?? null,
        cancelled: Boolean(o.cancelled_at),
      }));

      await Promise.all(
        children.map(async (c) => {
          const outcomes = await buildAttendanceOutcomes(admin, { studentId: c.id, occurrences });
          const map: Record<string, Shown> = {};
          for (const o of outcomes) {
            if (o.outcome === 'attended') map[o.occurrenceId] = 'attended';
            else if (o.outcome === 'late') map[o.occurrenceId] = 'late';
            else if (o.outcome === 'absent') map[o.occurrenceId] = 'missed';
          }
          attendance[c.id] = map;
        })
      );
    }

    return NextResponse.json({ children, attendance });
  } catch (err) {
    if (err instanceof ParentAccessError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[GET /api/parent/classes/[groupId]]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
