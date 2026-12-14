// GET / POST /api/tutor/pause-all — one break across every class a tutor runs.
//
// The same rules as the per-class control, applied in a loop: 7 days' notice, a
// mandatory end date, seats held, billing extended rather than refunded, and the
// same four emails fanned out per class.
//
// PARTIAL SUCCESS IS REPORTED, NOT HIDDEN
// Each class is applied independently and a failure on one does not abort the
// rest — a tutor going on holiday needs the other five classes paused even if one
// has a problem. The response names what failed, because "Pause All" that
// silently paused four of five is how a family gets charged during a break their
// tutor believes they announced.
//
// Classes already on a break are skipped rather than re-paused, so Pause All is
// safe to press twice and cannot stack two breaks on one class.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { PAUSE_NOTICE_DAYS, earliestPauseStartDate, scheduleTutorPause } from '@/lib/payments/tutorPause';
import { announceBreakToRoster, fanOutPauseNotice } from '@/lib/server/tutorPauseNotify';
import { cancelOccurrencesInBreak, notifyBreakSessions } from '@/lib/server/classBreak';
import { loadTutorClasses } from '@/lib/tutor/classSummaries';

export const dynamic = 'force-dynamic';

type ClassRow = { id: string; name: string | null; subject: string | null };

async function tutorClasses(
  admin: ReturnType<typeof getServiceClient>,
  tutorId: string
): Promise<ClassRow[]> {
  const { data } = await admin
    .from('groups')
    .select('id, name, subject, status')
    .eq('tutor_id', tutorId)
    // The same set My Classes lists: an archived class is not on the page, so
    // it must not count towards (or fail) a break the tutor never saw it in.
    .is('archived_at', null)
    .limit(200);
  return ((data ?? []) as unknown as Array<ClassRow & { status: string | null }>).filter(
    (g) => g.status !== 'ARCHIVED'
  );
}

export async function GET(_request: NextRequest) {
  try {
    const server = await getServerClient();
    const {
      data: { user },
    } = await server.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const admin = getServiceClient();
    const classes = await tutorClasses(admin, user.id);
    if (classes.length === 0) {
      return NextResponse.json({ classes: [], anyPaused: false, noticeDays: PAUSE_NOTICE_DAYS });
    }

    // The same break reading the class list and Home use (loadTutorClasses), so
    // the banner, the button count and each class card can never disagree about
    // which classes are on a break: they used to be computed three ways, and
    // the form offered to "Pause 5 classes" under five cards that said Paused.
    const { summaries } = await loadTutorClasses(admin, user.id);
    const byGroup = new Map<string, { start: string | null; end: string | null; active: boolean }>();
    for (const s of summaries) if (s.pause) byGroup.set(s.id, s.pause);

    const rows = classes.map((c) => {
      const p = byGroup.get(c.id);
      return {
        id: c.id,
        name: c.name || c.subject || 'Class',
        paused: Boolean(p),
        active: p?.active ?? false,
        start: p?.start ?? null,
        end: p?.end ?? null,
      };
    });

    return NextResponse.json({
      classes: rows,
      anyPaused: rows.some((r) => r.paused),
      pausedCount: rows.filter((r) => r.paused).length,
      // Started breaks vs booked ones, so the banner can say which.
      activeCount: rows.filter((r) => r.paused && r.active).length,
      noticeDays: PAUSE_NOTICE_DAYS,
      earliestStart: earliestPauseStartDate(),
    });
  } catch (err) {
    console.error('[GET /api/tutor/pause-all]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const server = await getServerClient();
    const {
      data: { user },
    } = await server.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = (await request.json().catch(() => ({}))) as {
      pauseStart?: string;
      pauseEnd?: string;
    };

    if (!body.pauseStart || !body.pauseEnd) {
      return NextResponse.json(
        { error: 'pauseStart and pauseEnd are both required — a break cannot be open-ended' },
        { status: 400 }
      );
    }

    if (!(new Date(body.pauseEnd) > new Date(body.pauseStart))) {
      return NextResponse.json({ error: 'The break must end after it starts.' }, { status: 400 });
    }

    const admin = getServiceClient();
    const classes = await tutorClasses(admin, user.id);
    if (classes.length === 0) {
      return NextResponse.json({ error: 'You have no classes to pause' }, { status: 409 });
    }

    const { summaries } = await loadTutorClasses(admin, user.id);
    const onBreak = new Set(summaries.filter((s) => s.pause).map((s) => s.id));

    const applied: string[] = [];
    const skipped: string[] = [];
    const failed: Array<{ id: string; name: string; reason: string }> = [];
    let familiesAffected = 0;
    let familiesNotified = 0;
    let othersNotified = 0;
    let sessionsCancelled = 0;

    for (const c of classes) {
      const name = c.name || c.subject || 'Class';

      // Already on a break (booked or running): skipping keeps Pause All
      // idempotent and stops two breaks stacking on one class. Read from the
      // same summary the list shows; a break that has ENDED no longer counts
      // (the old enrolment check skipped any class that had ever had one).
      if (onBreak.has(c.id)) {
        skipped.push(name);
        continue;
      }

      const result = await scheduleTutorPause(admin, {
        groupId: c.id,
        tutorId: user.id,
        pauseStart: body.pauseStart,
        pauseEnd: body.pauseEnd,
      });

      if (!result.ok) {
        // Logged and reported, never silent. One bad class must not stop the rest.
        failed.push({ id: c.id, name, reason: result.reason });
        continue;
      }

      familiesAffected += result.affected;
      applied.push(name);

      const out = await fanOutPauseNotice(admin, { groupId: c.id, kind: 'paused' });
      familiesNotified += out.notified;

      // The same follow-through as pausing one class: tell everyone else on the
      // roster, cancel the sessions inside the break, and tell them those went.
      // Each step is isolated so one class's mail trouble cannot undo the pause.
      try {
        const roster = await announceBreakToRoster(admin, {
          groupId: c.id,
          kind: 'paused',
          from: body.pauseStart,
          until: body.pauseEnd,
        });
        othersNotified += roster.notified;

        const cancelled = await cancelOccurrencesInBreak(admin, {
          groupId: c.id,
          tutorId: user.id,
          from: body.pauseStart,
          until: body.pauseEnd,
        });
        sessionsCancelled += cancelled.length;
        await notifyBreakSessions(admin, {
          groupId: c.id,
          kind: 'cancelled',
          occurrences: cancelled,
          until: body.pauseEnd,
          from: body.pauseStart,
        });
      } catch (e) {
        console.error('[pause-all] follow-up failed for', c.id, e);
      }
    }

    // 207 when some classes could not be paused: the caller must not read this as
    // a clean success and tell the tutor everything is on break.
    const status = failed.length > 0 ? 207 : 200;

    return NextResponse.json(
      {
        ok: failed.length === 0,
        applied,
        skipped,
        failed,
        familiesAffected,
        familiesNotified,
        othersNotified,
        // Everyone told, paying or not: a FREE class has no payment rows, so
        // familiesNotified alone read "0 families notified" for a class whose
        // members were all told (Dec 2026).
        studentsTold: familiesNotified + othersNotified,
        sessionsCancelled,
      },
      { status }
    );
  } catch (err) {
    console.error('[POST /api/tutor/pause-all]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
