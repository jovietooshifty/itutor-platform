// The four tutor-pause emails — §9 of the pause spec.
//
// All four are a FAN-OUT: every enrolled family, parent AND student both.
// Category: subscription changes, so §10.6 preferences and per-child mutes apply.
//
// THE ONE THING EVERY VARIANT MUST DO
// Name the cause. "A pause email that doesn't will read as a payment failure" —
// a family who thinks their card was declined behaves completely differently from
// one who knows the tutor is on holiday. So every subject and first line says
// break, and every body states the four concrete facts: the window, the seat is
// held, and the date money next leaves their account.
//
// AND THE ONE THING THEY MUST NOT DO
// Show a credit balance. The spec is explicit: surface the renewal date, never a
// balance. A parent wants to know when they will next be charged, not to be
// handed an accounting artefact to interpret.

import type { SupabaseClient } from '@supabase/supabase-js';
import { sendEmail, logEmailSend } from '@/lib/services/emailService';
import { renderEmail, type EmailBlock } from '@/lib/email/design';
import { notifyInApp, sendIfAllowed } from '@/lib/server/bookingRequestNotify';
import { resolveBreakRoster } from '@/lib/server/breakAudience';
import { shouldNotify } from '@/lib/server/notificationPreferences';
import { LONG_PAUSE_WEEKS, isLongPause } from '@/lib/payments/tutorPause';

export type PauseNoticeKind = 'paused' | 'extended' | 'resuming_early' | 'cancelled';

function appUrl(path: string): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL ?? 'https://myitutor.com').replace(/\/$/, '')}${path}`;
}

function fmtDate(iso: string | null): string {
  if (!iso) return 'a date to be confirmed';
  try {
    return new Date(iso).toLocaleDateString('en-TT', {
      day: 'numeric',
      month: 'long',
      timeZone: 'America/Port_of_Spain',
    });
  } catch {
    return iso;
  }
}

/**
 * The cancel option, as a block.
 *
 * Given EQUAL weight for long pauses rather than buried — with no platform cap
 * on pause length, informed family choice is the only thing standing in for one.
 * In the design system that is a plain notice plus the secondary link under the
 * button, which is the most prominent place for a second action that does not
 * compete with the first.
 */
function cancelNotice(className: string): EmailBlock {
  return {
    kind: 'notice',
    tone: 'neutral',
    title: 'This is a long break',
    body: `If you would rather not wait, you can cancel ${className} instead — your place is held either way until you decide. The link is under the button.`,
  };
}

type Recipient = { id: string; email: string | null; name: string | null; isParent: boolean };

type FamilyRow = {
  enrolmentId: string;
  studentId: string;
  adjustedRenewalDate: string | null;
  pauseStart: string | null;
  pauseEnd: string | null;
};

/**
 * Sends one notice to every family in a class that has not had it yet.
 *
 * pause_notified_at is the idempotency key: the cron re-runs this every tick, and
 * a family already told about THIS change is skipped. Every mutation in
 * tutorPause clears it, which is what makes an extension re-notify without
 * re-notifying for the original announcement.
 */
export async function fanOutPauseNotice(
  admin: SupabaseClient,
  params: {
    groupId: string;
    kind: PauseNoticeKind;
    /** Only for 'extended' and 'resuming_early' — the date families were told before. */
    previousEnd?: string | null;
  }
): Promise<{ notified: number }> {
  const { data: group } = await admin
    .from('groups')
    .select('id, name, subject, tutor_id')
    .eq('id', params.groupId)
    .maybeSingle();

  const g = group as {
    id: string;
    name: string | null;
    subject: string | null;
    tutor_id: string;
  } | null;
  if (!g) return { notified: 0 };

  const className = g.name || g.subject || 'Your class';

  const { data: tutor } = await admin
    .from('profiles')
    .select('full_name, display_name')
    .eq('id', g.tutor_id)
    .maybeSingle();
  const t = tutor as { full_name: string | null; display_name: string | null } | null;
  const tutorFirst = (t?.display_name || t?.full_name || 'Your tutor').split(' ')[0];

  const { data: rows } = await admin
    .from('group_enrollments')
    .select('id, student_id, adjusted_renewal_date, pause_start, pause_end')
    .eq('group_id', params.groupId)
    .eq('pause_reason', 'tutor_break')
    .is('pause_notified_at', null)
    .in('status', ['ACTIVE', 'GRACE'])
    .limit(500);

  const families: FamilyRow[] = ((rows ?? []) as unknown as Array<{
    id: string;
    student_id: string;
    adjusted_renewal_date: string | null;
    pause_start: string | null;
    pause_end: string | null;
  }>).map((r) => ({
    enrolmentId: r.id,
    studentId: r.student_id,
    adjustedRenewalDate: r.adjusted_renewal_date,
    pauseStart: r.pause_start,
    pauseEnd: r.pause_end,
  }));

  if (families.length === 0) return { notified: 0 };

  let notified = 0;

  for (const family of families) {
    const recipients = await resolveFamily(admin, family.studentId);

    const long =
      family.pauseStart && family.pauseEnd
        ? isLongPause(family.pauseStart, family.pauseEnd)
        : false;

    for (const r of recipients) {
      const { subject, html, text, inAppTitle, inAppBody } = compose({
        kind: params.kind,
        className,
        tutorFirst,
        pauseStart: family.pauseStart,
        pauseEnd: family.pauseEnd,
        previousEnd: params.previousEnd ?? null,
        renewal: family.adjustedRenewalDate,
        long,
        forParent: r.isParent,
        firstName: (r.name ?? 'there').split(' ')[0],
      });

      // In-app always; it is the record.
      await notifyInApp(admin, {
        userId: r.id,
        type: 'subscription_reactivation',
        title: inAppTitle,
        message: inAppBody,
        link: r.isParent ? '/parent/subscriptions' : '/student/classes',
      });

      if (!r.email) continue;

      const allowed = await shouldNotify(admin, {
        userId: r.id,
        category: 'subscription',
        channel: 'email',
        // Per-child mute applies on the parent's side.
        childId: r.isParent ? family.studentId : null,
      });

      if (!allowed) {
        await logEmailSend({
          userId: r.id,
          emailType: `tutor_pause_${params.kind}`,
          recipientEmail: r.email,
          subject,
          status: 'failed',
          errorMessage: 'skipped: muted by notification preferences',
        });
        continue;
      }

      const result = await sendEmail({ to: r.email, subject, html, text });
      await logEmailSend({
        userId: r.id,
        emailType: `tutor_pause_${params.kind}`,
        recipientEmail: r.email,
        subject,
        status: result.success ? 'success' : 'failed',
        errorMessage: result.error,
      });
    }

    // Stamped once per family, after both recipients, so a mid-family crash
    // retries the whole household rather than half of it.
    await admin
      .from('group_enrollments')
      .update({ pause_notified_at: new Date().toISOString() })
      .eq('id', family.enrolmentId);

    notified += 1;
  }

  return { notified };
}

/**
 * Tells the paying households that a break was cancelled.
 *
 * fanOutPauseNotice cannot do this: it finds families through the very
 * pause_reason the cancellation just cleared. So the caller hands over who was
 * affected, and the renewal date each one now has.
 */
export async function notifyBreakCancelled(
  admin: SupabaseClient,
  params: {
    groupId: string;
    families: Array<{ studentId: string; renewal: string | null }>;
    from: string | null;
    until: string | null;
  }
): Promise<{ notified: number }> {
  if (params.families.length === 0) return { notified: 0 };

  const { data: group } = await admin
    .from('groups')
    .select('id, name, subject, tutor_id')
    .eq('id', params.groupId)
    .maybeSingle();
  const g = group as { id: string; name: string | null; subject: string | null; tutor_id: string } | null;
  if (!g) return { notified: 0 };

  const className = g.name || g.subject || 'Your class';
  const { data: tutor } = await admin
    .from('profiles')
    .select('full_name, display_name')
    .eq('id', g.tutor_id)
    .maybeSingle();
  const t = tutor as { full_name: string | null; display_name: string | null } | null;
  const tutorFirst = (t?.display_name || t?.full_name || 'Your tutor').split(' ')[0];

  let notified = 0;
  for (const family of params.families) {
    try {
      const recipients = await resolveFamily(admin, family.studentId);
      for (const r of recipients) {
        const { subject, html, text, inAppTitle, inAppBody } = compose({
          kind: 'cancelled',
          className,
          tutorFirst,
          pauseStart: params.from,
          pauseEnd: params.until,
          previousEnd: null,
          renewal: family.renewal,
          long: false,
          forParent: r.isParent,
          firstName: (r.name ?? 'there').split(' ')[0],
        });

        await notifyInApp(admin, {
          userId: r.id,
          type: 'subscription_reactivation',
          title: inAppTitle,
          message: inAppBody,
          link: r.isParent ? '/parent/subscriptions' : '/student/classes',
        });
        if (!r.email) continue;

        const allowed = await shouldNotify(admin, {
          userId: r.id,
          category: 'subscription',
          channel: 'email',
          childId: r.isParent ? family.studentId : null,
        });
        if (!allowed) {
          await logEmailSend({
            userId: r.id,
            emailType: 'tutor_pause_cancelled',
            recipientEmail: r.email,
            subject,
            status: 'failed',
            errorMessage: 'skipped: muted by notification preferences',
          });
          continue;
        }
        const result = await sendEmail({ to: r.email, subject, html, text });
        await logEmailSend({
          userId: r.id,
          emailType: 'tutor_pause_cancelled',
          recipientEmail: r.email,
          subject,
          status: result.success ? 'success' : 'failed',
          errorMessage: result.error,
        });
      }
      notified += 1;
    } catch (e) {
      console.error('[notifyBreakCancelled] could not notify', family.studentId, e);
    }
  }
  return { notified };
}

async function resolveFamily(
  admin: SupabaseClient,
  studentId: string
): Promise<Recipient[]> {
  const out: Recipient[] = [];

  const { data: student } = await admin
    .from('profiles')
    .select('id, full_name, display_name, email')
    .eq('id', studentId)
    .maybeSingle();

  const s = student as {
    id: string;
    full_name: string | null;
    display_name: string | null;
    email: string | null;
  } | null;

  if (s) {
    out.push({
      id: s.id,
      email: s.email,
      name: s.display_name || s.full_name,
      isParent: false,
    });
  }

  const { data: link } = await admin
    .from('parent_child_links')
    .select('parent_id')
    .eq('child_id', studentId)
    .limit(1)
    .maybeSingle();

  const parentId = (link as { parent_id: string } | null)?.parent_id ?? null;
  if (!parentId) return out;

  const { data: parent } = await admin
    .from('profiles')
    .select('id, full_name, display_name, email')
    .eq('id', parentId)
    .maybeSingle();

  const p = parent as {
    id: string;
    full_name: string | null;
    display_name: string | null;
    email: string | null;
  } | null;

  if (p) {
    out.push({
      id: p.id,
      email: p.email,
      name: p.display_name || p.full_name,
      isParent: true,
    });
  }

  return out;
}

function compose(params: {
  kind: PauseNoticeKind;
  className: string;
  tutorFirst: string;
  pauseStart: string | null;
  pauseEnd: string | null;
  previousEnd: string | null;
  renewal: string | null;
  long: boolean;
  forParent: boolean;
  firstName: string;
}): { subject: string; html: string; text: string; inAppTitle: string; inAppBody: string } {
  const { className, tutorFirst, pauseStart, pauseEnd, renewal, long } = params;
  const from = fmtDate(pauseStart);
  const until = fmtDate(pauseEnd);
  const charge = fmtDate(renewal);

  // The charge sentence differs for a student, who is not the one being charged.
  const chargeLabel = params.forParent ? 'Your next charge' : 'Next payment';

  // Family 10. A pause is a schedule change to something already agreed, which
  // is exactly what that family is for, and the reader's question is always
  // "when, and what happens to my money" — so both are a detail panel rather
  // than bold words inside a sentence.
  const classesCta = { label: 'View class', href: appUrl('/student/classes') };
  const cancelCta = { label: 'Cancel this class instead', href: appUrl('/parent/subscriptions') };
  const showCancel = long && params.forParent;

  if (params.kind === 'cancelled') {
    // The tutor took the break off. Said plainly, with what it means for money:
    // a break that never began changes nothing; one that had begun restarts
    // billing on the renewal date shown.
    const began = pauseStart ? new Date(pauseStart).getTime() <= Date.now() : false;
    const subject = began ? `${className} is back on` : `The break for ${className} is cancelled`;
    const email = renderEmail({
      family: 'schedule-change',
      subject,
      heading: began ? `${className} is back on` : `The break for ${className} is off`,
      intro: `Hi ${params.firstName}, ${tutorFirst} has cancelled the break.`,
      eyebrow: 'Break cancelled',
      blocks: [
        {
          kind: 'details',
          rows: [
            { label: 'Your place', value: 'Held', strong: true },
            { label: began ? chargeLabel : 'Your payments', value: began ? charge : 'No change' },
          ],
        },
        { kind: 'paragraph', text: 'Sessions are back on the schedule as normal.' },
      ],
      cta: classesCta,
    });
    return {
      subject,
      inAppTitle: began ? `${className} is back on` : `The break for ${className} is cancelled`,
      inAppBody: began ? `Sessions are back on. Next charge ${charge}.` : 'Sessions carry on as normal. No change to your payments.',
      html: email.html,
      text: email.text,
    };
  }

  if (params.kind === 'resuming_early') {
    // §9.4 — the whole purpose is preventing an unexpected charge.
    const subject = `${className} resumes on ${until}`;
    const email = renderEmail({
      family: 'schedule-change',
      subject,
      heading: `${className} is coming back early`,
      intro: `Hi ${params.firstName}, this is earlier than previously advised.`,
      eyebrow: 'Break shortened',
      blocks: [
        {
          kind: 'details',
          rows: [
            { label: 'Resumes', value: until, strong: true },
            { label: chargeLabel, value: charge },
          ],
        },
        { kind: 'paragraph', text: 'Because the break is shorter, the payment date moves with it.' },
      ],
      cta: classesCta,
    });
    return {
      subject,
      inAppTitle: `${className} resumes on ${until}`,
      inAppBody: `Earlier than previously advised. Billing restarts ${charge}.`,
      html: email.html,
      text: email.text,
    };
  }

  if (params.kind === 'extended') {
    // §9.3
    const subject = `${className} break has been extended`;
    const email = renderEmail({
      family: 'schedule-change',
      subject,
      heading: `The break on ${className} is longer`,
      intro: `Hi ${params.firstName}, ${tutorFirst} has extended it.`,
      eyebrow: 'Break extended',
      blocks: [
        {
          kind: 'compare',
          beforeLabel: 'Was due to resume',
          before: fmtDate(params.previousEnd),
          afterLabel: 'Now resumes',
          after: until,
        },
        {
          kind: 'details',
          rows: [
            { label: 'Your place', value: 'Held', strong: true },
            { label: 'During the break', value: 'No payment taken' },
            { label: chargeLabel, value: charge },
          ],
        },
        ...(showCancel ? [cancelNotice(className)] : []),
      ],
      cta: classesCta,
      secondary: showCancel ? cancelCta : undefined,
    });
    return {
      subject,
      inAppTitle: `${className} break extended to ${until}`,
      inAppBody: `Your place is held. Next charge ${charge}.`,
      html: email.html,
      text: email.text,
    };
  }

  // §9.1 / §9.2 — the four facts, cause named first. Worded as upcoming until
  // the break has begun: families were told "is on break" eight days early.
  const started = pauseStart ? new Date(pauseStart).getTime() <= Date.now() : true;
  const subject = started ? `${className} is on break` : `A break is scheduled for ${className}`;
  const email = renderEmail({
    family: 'schedule-change',
    subject,
    heading: started ? `${className} is on break` : `A break is coming up for ${className}`,
    intro: `Hi ${params.firstName}, ${tutorFirst} has ${started ? 'paused the class' : 'scheduled a break'}.`,
    eyebrow: started ? 'Class paused' : 'Break scheduled',
    blocks: [
      {
        kind: 'details',
        rows: [
          { label: 'From', value: from },
          { label: 'Until', value: until, strong: true },
          { label: 'Your place', value: 'Held' },
          { label: 'During the break', value: 'No payment taken' },
          { label: chargeLabel, value: charge },
        ],
      },
      {
        kind: 'paragraph',
        text:
          'You are not losing the sessions — the dates move. Nothing is being refunded because nothing has been taken for teaching you have not had.',
      },
      ...(showCancel ? [cancelNotice(className)] : []),
    ],
    cta: classesCta,
    secondary: showCancel ? cancelCta : undefined,
    closing: long ? undefined : 'You can cancel at any time from your subscriptions page.',
  });
  return {
    subject,
    inAppTitle: started ? `${className} is on break until ${until}` : `Break scheduled for ${className}: ${from} to ${until}`,
    inAppBody: `Your place is held. Next charge ${charge}.`,
    html: email.html,
    text: email.text,
  };
}

// ---------------------------------------------------------------------------
// Everyone else on the roster
// ---------------------------------------------------------------------------

/**
 * Tells the rest of a class's roster about a break: free-class members,
 * secure-spot and suspended places, and each one's linked parents. The paying
 * households are fanOutPauseNotice's (their notice is about billing); see
 * lib/server/breakAudience.ts for who counts. Called by the pause routes when
 * a break is scheduled, extended or shortened. In-app always, email through
 * the schedule-change preferences.
 *
 * Returns the number of students whose households were told.
 */
export async function announceBreakToRoster(
  admin: SupabaseClient,
  params: {
    groupId: string;
    kind: PauseNoticeKind;
    /** The break's first day, when known. */
    from: string | null;
    /** When the class comes back (the new date, for 'extended' / 'resuming_early'). */
    until: string | null;
    /** Only for 'extended' and 'resuming_early'. */
    previousEnd?: string | null;
    /** Students already told another way (the paying households of a cancelled break). */
    excludeStudentIds?: string[];
  }
): Promise<{ notified: number }> {
  const { data: group } = await admin
    .from('groups')
    .select('id, name, subject, tutor_id')
    .eq('id', params.groupId)
    .maybeSingle();
  const g = group as { id: string; name: string | null; subject: string | null; tutor_id: string } | null;
  if (!g) return { notified: 0 };

  const className = g.name || g.subject || 'Your class';
  const { data: tutor } = await admin
    .from('profiles')
    .select('full_name, display_name')
    .eq('id', g.tutor_id)
    .maybeSingle();
  const t = tutor as { full_name: string | null; display_name: string | null } | null;
  const tutorFirst = (t?.display_name || t?.full_name || 'Your tutor').split(' ')[0];

  const resolved = await resolveBreakRoster(admin, params.groupId);
  const skip = new Set(params.excludeStudentIds ?? []);
  const recipients = resolved.recipients.filter((r) => !skip.has(r.studentId));
  if (recipients.length === 0) return { notified: 0 };

  const told = new Set<string>();
  for (const r of recipients) {
    try {
      const msg = composeRoster({
        kind: params.kind,
        className,
        tutorFirst,
        from: params.from,
        until: params.until,
        previousEnd: params.previousEnd ?? null,
        forParent: r.isParent,
        firstName: (r.name ?? 'there').split(' ')[0],
      });

      await notifyInApp(admin, {
        userId: r.id,
        type: 'tutor_cancelled_session',
        title: msg.inAppTitle,
        message: msg.inAppBody,
        link: r.isParent ? '/parent/classes' : '/student/classes',
        metadata: { groupId: params.groupId, classBreak: params.kind },
      });

      if (r.email) {
        await sendIfAllowed(admin, {
          userId: r.id,
          type: 'tutor_cancelled_session',
          childId: r.isParent ? r.studentId : null,
          to: r.email,
          subject: msg.subject,
          html: msg.html,
          text: msg.text,
          emailType: `class_break_notice_${params.kind}`,
        });
      }
      told.add(r.studentId);
    } catch (e) {
      // One bad address must not stop the rest of the class being told.
      console.error('[announceBreakToRoster] could not notify', r.id, e);
    }
  }

  return { notified: told.size };
}

function composeRoster(params: {
  kind: PauseNoticeKind;
  className: string;
  tutorFirst: string;
  from: string | null;
  until: string | null;
  previousEnd: string | null;
  forParent: boolean;
  firstName: string;
}): { subject: string; html: string; text: string; inAppTitle: string; inAppBody: string } {
  const { className, tutorFirst } = params;
  const from = fmtDate(params.from);
  const until = fmtDate(params.until);
  const started = params.from ? new Date(params.from).getTime() <= Date.now() : false;
  const cta = { label: 'View class', href: appUrl(params.forParent ? '/parent/classes' : '/student/classes') };

  if (params.kind === 'cancelled') {
    const subject = started ? `${className} is back on` : `The break for ${className} is cancelled`;
    const email = renderEmail({
      family: 'schedule-change',
      subject,
      heading: started ? `${className} is back on` : `The break for ${className} is off`,
      intro: `Hi ${params.firstName}, ${tutorFirst} has cancelled the break.`,
      eyebrow: 'Break cancelled',
      blocks: [
        { kind: 'details', rows: [{ label: 'Your place', value: 'Held', strong: true }] },
        { kind: 'paragraph', text: 'Sessions are back on the schedule as normal.' },
      ],
      cta,
    });
    return {
      subject,
      inAppTitle: started ? `${className} is back on` : `The break for ${className} is cancelled`,
      inAppBody: 'Sessions are back on the schedule as normal.',
      html: email.html,
      text: email.text,
    };
  }

  if (params.kind === 'resuming_early') {
    const subject = `${className} resumes on ${until}`;
    const email = renderEmail({
      family: 'schedule-change',
      subject,
      heading: `${className} is coming back early`,
      intro: `Hi ${params.firstName}, this is earlier than previously advised.`,
      eyebrow: 'Break shortened',
      blocks: [
        { kind: 'details', rows: [{ label: 'Resumes', value: until, strong: true }, { label: 'Your place', value: 'Held' }] },
        { kind: 'paragraph', text: 'Sessions from that date are back on the schedule.' },
      ],
      cta,
    });
    return {
      subject,
      inAppTitle: `${className} resumes on ${until}`,
      inAppBody: 'Earlier than previously advised. Your place is held.',
      html: email.html,
      text: email.text,
    };
  }

  if (params.kind === 'extended') {
    const subject = `${className} break has been extended`;
    const email = renderEmail({
      family: 'schedule-change',
      subject,
      heading: `The break on ${className} is longer`,
      intro: `Hi ${params.firstName}, ${tutorFirst} has extended it.`,
      eyebrow: 'Break extended',
      blocks: [
        { kind: 'compare', beforeLabel: 'Was due to resume', before: fmtDate(params.previousEnd), afterLabel: 'Now resumes', after: until },
        { kind: 'details', rows: [{ label: 'Your place', value: 'Held', strong: true }] },
      ],
      cta,
    });
    return {
      subject,
      inAppTitle: `${className} break extended to ${until}`,
      inAppBody: 'Your place is held.',
      html: email.html,
      text: email.text,
    };
  }

  // Announced. Worded as upcoming unless it has already begun.
  const subject = started ? `${className} is on break` : `A break is scheduled for ${className}`;
  const email = renderEmail({
    family: 'schedule-change',
    subject,
    heading: started ? `${className} is on break` : `A break is coming up for ${className}`,
    intro: `Hi ${params.firstName}, ${tutorFirst} has ${started ? 'paused the class' : 'scheduled a break for the class'}.`,
    eyebrow: started ? 'Class paused' : 'Break scheduled',
    blocks: [
      {
        kind: 'details',
        rows: [
          { label: 'From', value: from },
          { label: 'Class resumes', value: until, strong: true },
          { label: 'Your place', value: 'Held' },
        ],
      },
      {
        kind: 'paragraph',
        text: 'Sessions during the break are cancelled. Sessions after it go ahead as normal.',
      },
    ],
    cta,
  });
  return {
    subject,
    inAppTitle: started ? `${className} is on break until ${until}` : `Break scheduled for ${className}: ${from} to ${until}`,
    inAppBody: 'Your place is held. Sessions during the break are cancelled.',
    html: email.html,
    text: email.text,
  };
}

export { LONG_PAUSE_WEEKS };
