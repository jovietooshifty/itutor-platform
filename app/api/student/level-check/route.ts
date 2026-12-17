// GET  /api/student/level-check   -> { ask: boolean }
// POST /api/student/level-check   { enteringForm6: boolean } -> { level }
//
// The one step in a student's school career that is not taken for them. Form 1
// to Form 4 and Lower 6 move up by themselves on 1 July
// (/api/cron/progress-student-levels); Form 5 is where school ends for most, so
// a Form 5 student who returns after a 1 July is ASKED: "Are you entering
// Form 6?" (components/student/v2/StudentLevelCheck).
//
//   yes -> form_level becomes Lower 6 (and the same yearly move then carries
//          them to Upper 6)
//   no  -> they stay in Form 5; the question is not asked again until the next
//          1 July
//
// "Ask" means: a student, in Form 5, whose form_level_school_year is before the
// current school year. Students who have only just set Form 5 (sign-up, editing
// their profile) are stamped with this year and are never asked.
//
// Without migration 341 there is no stamp to compare, so GET answers
// { ask: false } rather than an error the screen would have to hide.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { schoolYearOf, trinidadToday } from '@/lib/classes/academicCalendar';
import { STUDENT_ASKED_LEVEL, STUDENT_SIXTH_FORM_ENTRY } from '@/lib/students/levelProgression';

export const dynamic = 'force-dynamic';
// Reads must be current. Without this, identical Supabase GETs can be answered
// from Next's data cache, so a student changed since the last run looks unchanged.
export const fetchCache = 'force-no-store';
export const runtime = 'nodejs';

function isSchemaMismatch(error: unknown): boolean {
  const err = error as { code?: unknown; message?: unknown } | null;
  const code = String(err?.code ?? '');
  const message = String(err?.message ?? '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    message.includes('does not exist') ||
    message.includes('could not find')
  );
}

async function loadState() {
  const server = await getServerClient();
  const {
    data: { user },
    error: authError,
  } = await server.auth.getUser();
  if (authError || !user) return { status: 401 as const };

  const admin = getServiceClient();
  const { data, error } = await admin
    .from('profiles')
    .select('role, form_level, form_level_school_year')
    .eq('id', user.id)
    .maybeSingle();

  if (error) {
    if (isSchemaMismatch(error)) return { status: 200 as const, ask: false };
    return { status: 500 as const, message: error.message };
  }

  const schoolYear = schoolYearOf(trinidadToday());
  const stamped = Number(data?.form_level_school_year);
  const ask =
    data?.role === 'student' &&
    data?.form_level === STUDENT_ASKED_LEVEL &&
    Number.isFinite(stamped) &&
    stamped < schoolYear;

  return { status: 200 as const, ask, userId: user.id, admin, schoolYear, stamped };
}

export async function GET() {
  const state = await loadState();
  if (state.status === 401) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (state.status === 500) return NextResponse.json({ error: state.message }, { status: 500 });
  return NextResponse.json({ ask: state.ask });
}

export async function POST(request: NextRequest) {
  let body: { enteringForm6?: unknown } = {};
  try {
    body = await request.json();
  } catch {
    // falls through to the validation below
  }
  if (typeof body.enteringForm6 !== 'boolean') {
    return NextResponse.json({ error: 'enteringForm6 must be true or false.' }, { status: 400 });
  }

  const state = await loadState();
  if (state.status === 401) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (state.status === 500) return NextResponse.json({ error: state.message }, { status: 500 });
  if (!state.ask || !('admin' in state) || !state.admin) {
    // Nothing to answer: already answered, not in Form 5, or not a student.
    return NextResponse.json({ error: 'There is nothing to confirm.' }, { status: 409 });
  }

  const { admin, userId, schoolYear, stamped } = state;
  const patch = body.enteringForm6
    ? { form_level: STUDENT_SIXTH_FORM_ENTRY, form_level_school_year: schoolYear }
    : { form_level_school_year: schoolYear };

  // Guarded on what was read, so two tabs answering at once cannot disagree.
  const { data: moved, error } = await admin
    .from('profiles')
    .update(patch)
    .eq('id', userId)
    .eq('role', 'student')
    .eq('form_level', STUDENT_ASKED_LEVEL)
    .eq('form_level_school_year', stamped)
    .select('form_level');

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!moved || moved.length === 0) {
    return NextResponse.json({ error: 'Your level changed in the meantime.' }, { status: 409 });
  }

  return NextResponse.json({ level: moved[0].form_level });
}
