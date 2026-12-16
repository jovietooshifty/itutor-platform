// POST /api/tutor/classes/[classId]/pause — the tutor-pause spec, §2 and §4.
//
// Four actions: pause (announce), extend, resume-early, cancel (take the break
// off altogether, announced or running; no notice period, see cancelTutorPause).
//
// AUTHORITY: the tutor of this class, alone. No admin approval — §2 is explicit.
// That is safe specifically because pause_end is mandatory and auto-resume fires
// on it without anyone acting, so a tutor cannot leave a class paused
// indefinitely and there is nothing for an admin to have to un-stick.
//
// All three enforce the same 7 days' notice, including resume-early: "billing
// restarting unannounced is its own complaint — a family charged ahead of
// schedule has a legitimate grievance."

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import {
  PAUSE_NOTICE_DAYS,
  earliestPauseStartDate,
  cancelTutorPause,
  extendTutorPause,
  resumeTutorPauseEarly,
  scheduleTutorPause,
} from '@/lib/payments/tutorPause';
import { announceBreakToRoster, fanOutPauseNotice, notifyBreakCancelled } from '@/lib/server/tutorPauseNotify';
import {
  cancelOccurrencesInBreak,
  loadClassBreak,
  notifyBreakSessions,
  restoreBreakOccurrences,
} from '@/lib/server/classBreak';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ classId: string }> };

/**
 * Current pause state for the control in the class's Danger zone.
 *
 * Reports the earliest notice date too, so the form can refuse an impossible
 * date before the tutor commits to it rather than after.
 */
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const server = await getServerClient();
    const {
      data: { user },
    } = await server.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { classId } = await params;
    const admin = getServiceClient();

    const { data: group } = await admin
      .from('groups')
      .select('id, tutor_id, name, enrolment_closed_until')
      .eq('id', classId)
      .maybeSingle();

    const g = group as {
      id: string;
      tutor_id: string;
      name: string | null;
      enrolment_closed_until: string | null;
    } | null;
    if (!g) return NextResponse.json({ error: 'Class not found' }, { status: 404 });
    if (g.tutor_id !== user.id) {
      return NextResponse.json({ error: 'Not your class' }, { status: 403 });
    }

    const { data: rows } = await admin
      .from('group_enrollments')
      .select('id, pause_start, pause_end, paused_at, adjusted_renewal_date')
      .eq('group_id', classId)
      .eq('pause_reason', 'tutor_break')
      .in('status', ['ACTIVE', 'GRACE'])
      .limit(1);

    const row = ((rows ?? []) as unknown as Array<{
      pause_start: string | null;
      pause_end: string | null;
      paused_at: string | null;
      adjusted_renewal_date: string | null;
    }>)[0];

    const { count: familyCount } = await admin
      .from('group_enrollments')
      .select('*', { count: 'exact', head: true })
      .eq('group_id', classId)
      .in('status', ['ACTIVE', 'GRACE'])
      .is('cancelled_at', null);

    const earliestStart = earliestPauseStartDate();

    // The class's own record of the break (migration 281), which exists with
    // or without paying families. Paying families' rows still win for billing
    // detail (adjusted renewal).
    const classBreak = await loadClassBreak(admin, classId);

    return NextResponse.json({
      className: g.name,
      familyCount: familyCount ?? 0,
      noticeDays: PAUSE_NOTICE_DAYS,
      earliestStart,
      enrolmentClosedUntil: g.enrolment_closed_until,
      pause: row
        ? {
            scheduled: true,
            // A pause can be announced but not yet begun; the tutor needs to see
            // which, because only one of those has already stopped billing.
            active: Boolean(row.paused_at),
            start: row.pause_start,
            end: row.pause_end,
            adjustedRenewal: row.adjusted_renewal_date,
          }
        : classBreak.state !== 'none'
          ? {
              scheduled: true,
              active: classBreak.state === 'active',
              start: classBreak.from,
              end: classBreak.until,
              adjustedRenewal: null,
            }
          : { scheduled: false, active: false, start: null, end: null, adjustedRenewal: null },
    });
  } catch (err) {
    console.error('[GET /api/tutor/classes/[classId]/pause]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

const NOTICE_MESSAGE = `A change to a class break needs at least ${PAUSE_NOTICE_DAYS} days' notice, so families are not surprised by it.`;

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const server = await getServerClient();
    const {
      data: { user },
    } = await server.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { classId } = await params;
    const admin = getServiceClient();

    // Authority: this tutor's own class, and nobody else's.
    const { data: group } = await admin
      .from('groups')
      .select('id, tutor_id, name')
      .eq('id', classId)
      .maybeSingle();

    const g = group as { id: string; tutor_id: string; name: string | null } | null;
    if (!g) return NextResponse.json({ error: 'Class not found' }, { status: 404 });
    if (g.tutor_id !== user.id) {
      return NextResponse.json({ error: 'Not your class' }, { status: 403 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      pauseStart?: string;
      pauseEnd?: string;
      newPauseEnd?: string;
      newResumeAt?: string;
    };

    // Captured before the change so the extension email can say "it was due to
    // resume on X; it will now resume on Y".
    const { data: before } = await admin
      .from('group_enrollments')
      .select('pause_end')
      .eq('group_id', classId)
      .eq('pause_reason', 'tutor_break')
      .limit(1)
      .maybeSingle();
    const breakBefore = await loadClassBreak(admin, classId);
    const previousEnd = (before as { pause_end: string | null } | null)?.pause_end ?? breakBefore.until ?? null;

    if (body.action === 'pause') {
      if (!body.pauseStart || !body.pauseEnd) {
        return NextResponse.json(
          { error: 'pauseStart and pauseEnd are both required — a break cannot be open-ended' },
          { status: 400 }
        );
      }

      const result = await scheduleTutorPause(admin, {
        groupId: classId,
        tutorId: user.id,
        pauseStart: body.pauseStart,
        pauseEnd: body.pauseEnd,
      });

      if (!result.ok) return failure(result.reason);

      // Announced now, so families hear before enrolment reopens or the pause
      // begins. The cron re-runs this harmlessly for anything missed.
      const { notified } = await fanOutPauseNotice(admin, { groupId: classId, kind: 'paused' });
      // fanOutPauseNotice reaches billable families only. Free-class members,
      // secure spots and linked parents are told here.
      const roster = await announceBreakToRoster(admin, {
        groupId: classId,
        kind: 'paused',
        from: body.pauseStart,
        until: body.pauseEnd,
      });

      // Sessions inside the break are cancelled (soft), and every enrolled
      // student and linked parent is told. Sessions after it stay.
      const cancelled = await cancelOccurrencesInBreak(admin, {
        groupId: classId,
        tutorId: user.id,
        from: body.pauseStart,
        until: body.pauseEnd,
      });
      await notifyBreakSessions(admin, { groupId: classId, kind: 'cancelled', occurrences: cancelled, until: body.pauseEnd, from: body.pauseStart }).catch(
        (e) => console.error('[pause] session notice failed:', e)
      );

      return NextResponse.json({
        ok: true,
        action: 'pause',
        familiesAffected: result.affected,
        familiesNotified: notified,
        othersNotified: roster.notified,
        // Every student whose household heard, paying or not.
        studentsTold: notified + roster.notified,
        sessionsCancelled: cancelled.length,
        enrolmentClosedUntil: body.pauseEnd,
      });
    }

    if (body.action === 'extend') {
      if (!body.newPauseEnd) {
        return NextResponse.json({ error: 'newPauseEnd is required' }, { status: 400 });
      }

      const result = await extendTutorPause(admin, {
        groupId: classId,
        tutorId: user.id,
        newPauseEnd: body.newPauseEnd,
      });
      if (!result.ok) return failure(result.reason);

      const { notified } = await fanOutPauseNotice(admin, {
        groupId: classId,
        kind: 'extended',
        previousEnd,
      });
      const roster = await announceBreakToRoster(admin, {
        groupId: classId,
        kind: 'extended',
        from: breakBefore.from,
        until: body.newPauseEnd,
        previousEnd,
      });

      // The extra stretch of the break loses its sessions too.
      const cancelled = await cancelOccurrencesInBreak(admin, {
        groupId: classId,
        tutorId: user.id,
        from: previousEnd ?? breakBefore.from ?? new Date().toISOString(),
        until: body.newPauseEnd,
      });
      await notifyBreakSessions(admin, { groupId: classId, kind: 'cancelled', occurrences: cancelled, until: body.newPauseEnd, from: breakBefore.from }).catch(
        (e) => console.error('[pause] session notice failed:', e)
      );

      return NextResponse.json({
        ok: true,
        action: 'extend',
        familiesAffected: result.affected,
        familiesNotified: notified,
        othersNotified: roster.notified,
        // Every student whose household heard, paying or not.
        studentsTold: notified + roster.notified,
        sessionsCancelled: cancelled.length,
      });
    }

    if (body.action === 'resume-early') {
      if (!body.newResumeAt) {
        return NextResponse.json({ error: 'newResumeAt is required' }, { status: 400 });
      }

      const result = await resumeTutorPauseEarly(admin, {
        groupId: classId,
        tutorId: user.id,
        newResumeAt: body.newResumeAt,
      });
      if (!result.ok) return failure(result.reason);

      const { notified } = await fanOutPauseNotice(admin, {
        groupId: classId,
        kind: 'resuming_early',
        previousEnd,
      });
      const roster = await announceBreakToRoster(admin, {
        groupId: classId,
        kind: 'resuming_early',
        from: breakBefore.from,
        until: body.newResumeAt,
        previousEnd,
      });

      // Coming back sooner restores the sessions the break cancelled from the
      // new return date on (only those — never one cancelled for another reason).
      const restored = await restoreBreakOccurrences(admin, { groupId: classId, fromInstant: body.newResumeAt });
      await notifyBreakSessions(admin, { groupId: classId, kind: 'restored', occurrences: restored, until: body.newResumeAt }).catch(
        (e) => console.error('[pause] session notice failed:', e)
      );

      // Note: billing does not restart here. The pause end simply moved, and the
      // same auto-resume path lifts collection on that date — after families have
      // been told, which is the point of requiring notice.
      return NextResponse.json({
        ok: true,
        action: 'resume-early',
        familiesAffected: result.affected,
        familiesNotified: notified,
        othersNotified: roster.notified,
        // Every student whose household heard, paying or not.
        studentsTold: notified + roster.notified,
        resumesOn: body.newResumeAt,
      });
    }

    if (body.action === 'cancel') {
      const result = await cancelTutorPause(admin, { groupId: classId, tutorId: user.id });
      if (!result.ok) return failure(result.reason);

      // Paying households first: their renewal date is part of the message and
      // their break records are already cleared, so they are named explicitly.
      const { notified } = await notifyBreakCancelled(admin, {
        groupId: classId,
        families: result.families,
        from: result.breakFrom,
        until: result.breakUntil,
      });

      // Some family's billing could not be restarted: their break is still on,
      // so the class is NOT off the break yet. Nothing more is announced or
      // restored; pressing the button again picks up the rest.
      if (result.failed > 0) {
        return NextResponse.json(
          {
            error: 'could_not_resume_billing',
            message: `${plural(result.failed, 'family', 'families')} could not be taken off the break just now. The rest were. Try again in a minute.`,
            familiesAffected: result.families.length,
          },
          { status: 502 }
        );
      }

      const roster = await announceBreakToRoster(admin, {
        groupId: classId,
        kind: 'cancelled',
        from: result.breakFrom,
        until: result.breakUntil,
        // Already told above.
        excludeStudentIds: result.families.map((f) => f.studentId),
      });

      // Sessions the break cancelled come back (only those it cancelled, and
      // only ones still ahead). The cancellation notice says so; no second one.
      const restored = await restoreBreakOccurrences(admin, {
        groupId: classId,
        fromInstant: result.breakFrom ?? new Date().toISOString(),
      });

      return NextResponse.json({
        ok: true,
        action: 'cancel',
        familiesAffected: result.families.length,
        familiesNotified: notified,
        othersNotified: roster.notified,
        studentsTold: notified + roster.notified,
        sessionsRestored: restored.length,
      });
    }

    return NextResponse.json(
      { error: 'action must be pause, extend, resume-early or cancel' },
      { status: 400 }
    );
  } catch (err) {
    console.error('[POST /api/tutor/classes/[classId]/pause]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function failure(reason: string) {
  const status = reason === 'no_active_tutor_pause' ? 409 : 400;
  const message =
    reason === 'insufficient_notice'
      ? NOTICE_MESSAGE
      : reason === 'pause_end_must_be_after_start'
        ? 'The break has to end after it starts.'
        : reason === 'not_earlier_than_current_end'
          ? 'That is not earlier than the date families were already given.'
          : reason === 'no_active_tutor_pause'
            ? 'This class does not have a break to change.'
            : reason === 'could_not_record_break'
              ? 'The break could not be saved, so nobody was told. Try again in a minute.'
              : reason;

  return NextResponse.json({ error: reason, message }, { status });
}
