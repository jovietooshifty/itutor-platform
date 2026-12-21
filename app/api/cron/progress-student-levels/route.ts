// GET /api/cron/progress-student-levels
// Headers: Authorization: Bearer <CRON_SECRET>
// Query:   ?dry_run=true                    report who would move, write nothing
//          ?dry_run=true&as_of=YYYY-MM-DD   ...as though Trinidad today were that date
//
// Daily at 04:20 UTC (00:20 in Trinidad), five minutes after the class job. On
// 1 July every student in Form 1 to Form 4 moves up one level, and Lower 6
// moves to Upper 6. FORM 5 IS NOT MOVED: that student is asked "Are you entering
// Form 6?" when they next open the app (/api/student/level-check), and a yes
// makes them Lower 6, which this job then carries on. See
// lib/students/levelProgression for the ladder and what never moves (SEA,
// Form 5 until answered, Upper 6, empty).
//
// HOW IT KNOWS. profiles.form_level_school_year (migration 341) is the school
// year in which form_level was last true. A student stamped 2026 and read in
// school year 2027 is one level behind. The move writes the new level and the
// new year in one statement, so a second run, or any run until the next 1 July,
// finds nothing to do. It runs daily rather than yearly so a 1 July run that was
// missed or failed heals itself the next morning, and every other day costs one
// empty query.
//
// A student who missed several years (the job was off) moves several levels at
// once, stopping at the top of the ladder.
//
// ANYONE WHO CHANGES THEIR OWN LEVEL is believed: the migration 341 trigger
// re-stamps the year whenever form_level is edited, so they are not moved again
// until the next 1 July.
//
// COMPARE-AND-SWAP. The update is guarded on the level and year it read. A
// student who corrected their level between the read and the write has told us
// the truth themselves, and a level computed from the stale read must not
// overwrite it. That row counts as lost_race and is not retried.
//
// NO EMAILS, NO NOTIFICATIONS. Staging is a branch of production holding real
// addresses, and every student moving up on the same day is not news to anyone.
// Moving form_level does set off the school-community trigger (migration 045),
// which is wanted: the student's form community moves with them.
//
// KILL SWITCH. STUDENT_LEVEL_PROGRESSION_ENABLED=false answers 200 and does
// nothing. Unset means on.
//
// Vercel fires crons only on production, so on staging this is run by hand.
// A dry run with as_of shows what a 1 July will do before it arrives:
//
//   curl -H "Authorization: Bearer $CRON_SECRET" \
//     "$APP_URL/api/cron/progress-student-levels?dry_run=true&as_of=2027-07-01"
//
// In a dry run `progressed` stays 0 and `rows` lists who would move; counts only,
// no names, since the response lands in logs. In a real run `rows` lists who did.
//
// Without migration 341 the select fails on the missing column. The job answers
// 200 with skipped:'schema_missing' rather than a 500 every night nobody can act on.

import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { schoolYearOf, trinidadToday } from '@/lib/classes/academicCalendar';
import { STUDENT_PROGRESSING_LEVELS, studentLevelAfter } from '@/lib/students/levelProgression';

export const dynamic = 'force-dynamic';
// Reads must be current. Without this, identical Supabase GETs can be answered
// from Next's data cache, so a student changed since the last run looks unchanged.
export const fetchCache = 'force-no-store';
export const runtime = 'nodejs';
export const maxDuration = 60;

/** Rows per select. */
const PAGE_SIZE = 500;

/**
 * Pages per run: 20,000 students per night. A run that hits it says so, and the
 * rest move on the next run, since they are still candidates.
 */
const MAX_PAGES = 40;

/**
 * No new student is started after this, leaving room under maxDuration for the
 * one in flight. Whatever is left is still a candidate tomorrow.
 */
const TIME_BUDGET_MS = 50_000;

const COLUMNS = 'id, form_level, form_level_school_year';

interface CandidateRow {
  id: string;
  form_level: string;
  form_level_school_year: number;
}

interface ProgressRow {
  id: string;
  from: string;
  to: string;
  years: number;
}

interface ProgressResult {
  dry_run: boolean;
  today: string;
  school_year: number;
  candidates: number;
  progressed: number;
  lost_race: number;
  rows: ProgressRow[];
  errors: string[];
}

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

/** 'YYYY-MM-DD' naming a day that exists, so 2027-02-30 is refused, not rolled over. */
function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (process.env.STUDENT_LEVEL_PROGRESSION_ENABLED === 'false') {
    return NextResponse.json({ skipped: 'disabled' });
  }

  const params = request.nextUrl.searchParams;
  const dryRun = params.get('dry_run') === 'true';
  const asOf = params.get('as_of');

  // A pretend date is for looking only. A real run as of next July would stamp
  // students with a school year that has not started and move them to a level
  // they are not in yet.
  if (asOf !== null) {
    if (!dryRun) {
      return NextResponse.json({ error: 'as_of is only allowed together with dry_run=true.' }, { status: 400 });
    }
    if (!isCalendarDate(asOf)) {
      return NextResponse.json({ error: 'as_of must be a real date written YYYY-MM-DD.' }, { status: 400 });
    }
  }

  const today = asOf ?? trinidadToday();
  const schoolYear = schoolYearOf(today);
  const service = getServiceClient();
  const startedAt = Date.now();

  const result: ProgressResult = {
    dry_run: dryRun,
    today,
    school_year: schoolYear,
    candidates: 0,
    progressed: 0,
    lost_race: 0,
    rows: [],
    errors: [],
  };

  // Keyset pages on id, not offsets: a real run moves students out of the
  // candidate set as it goes, so offset paging would skip a page's worth each
  // time. Paging past the last id seen is stable whatever has been written.
  let cursor: string | null = null;
  let exhausted = false;
  let outOfTime = false;
  let failedMoves = 0;

  for (let page = 0; page < MAX_PAGES && !exhausted && !outOfTime; page++) {
    let query = service
      .from('profiles')
      .select(COLUMNS)
      .eq('role', 'student')
      .in('form_level', [...STUDENT_PROGRESSING_LEVELS])
      .lt('form_level_school_year', schoolYear);
    if (cursor) query = query.gt('id', cursor);

    const { data, error } = await query.order('id', { ascending: true }).limit(PAGE_SIZE);

    if (error) {
      if (isSchemaMismatch(error)) {
        console.warn('[progress-student-levels] profiles.form_level_school_year is missing; skipped.', error.message);
        return NextResponse.json({ ...result, skipped: 'schema_missing' });
      }
      console.error('[progress-student-levels] candidate query failed:', error.message);
      return NextResponse.json({ ...result, error: error.message }, { status: 500 });
    }

    const batch = (data ?? []) as unknown as CandidateRow[];
    if (batch.length < PAGE_SIZE) exhausted = true;
    if (batch.length > 0) cursor = batch[batch.length - 1].id;

    for (const row of batch) {
      if (!dryRun && Date.now() - startedAt > TIME_BUDGET_MS) {
        outOfTime = true;
        result.errors.push(
          'Stopped at the time budget. The students not reached are still candidates and move on the next run.',
        );
        break;
      }

      result.candidates += 1;

      const from = row.form_level;
      const stamped = Number(row.form_level_school_year);
      const years = schoolYear - stamped;
      const to = studentLevelAfter(from, years);

      // The select only returns progressing levels a year or more behind, and
      // each has a next rung. The guard for the day that stops being true.
      if (!to || to === from) continue;

      const entry: ProgressRow = { id: row.id, from, to, years };

      if (dryRun) {
        result.rows.push(entry);
        continue;
      }

      const { data: moved, error: moveError } = await service
        .from('profiles')
        .update({ form_level: to, form_level_school_year: schoolYear })
        .eq('id', row.id)
        .eq('form_level', from)
        .eq('form_level_school_year', stamped)
        .select('id');

      if (moveError) {
        failedMoves += 1;
        result.errors.push(`${row.id}: ${moveError.message}`);
        continue;
      }
      if (!moved || moved.length === 0) {
        result.lost_race += 1;
        continue;
      }

      result.progressed += 1;
      result.rows.push(entry);
    }
  }

  if (!exhausted && !outOfTime) {
    result.errors.push(
      `Stopped after ${MAX_PAGES} pages of ${PAGE_SIZE}. ${
        dryRun ? 'Students past that are not listed.' : 'Students past that move on the next run.'
      }`,
    );
  }

  console.log('[progress-student-levels]', {
    dry_run: result.dry_run,
    today: result.today,
    school_year: result.school_year,
    candidates: result.candidates,
    progressed: result.progressed,
    lost_race: result.lost_race,
    errors: result.errors.length,
  });

  // A student who failed to move answers 500, so the run shows as failed on
  // Vercel's cron dashboard rather than leaving them a year behind unnoticed. A
  // lost race, the time budget and the page cap stay 200: those students are
  // still candidates for the next run.
  return NextResponse.json(result, { status: failedMoves > 0 ? 500 : 200 });
}
