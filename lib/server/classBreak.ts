/**
 * Class break ("Pause class"), server side: the class-level record, the
 * session cancellations it implies, the families' notice, and the checkout
 * refusal. Billing is NOT handled here — it stays on the subscription pause
 * machinery of migrations 227/228 (lib/payments/tutorPause.ts).
 *
 * Sessions inside the break are SOFT-cancelled (status 'cancelled',
 * cancelled_at, cancelled_by = the tutor, cancellation_note) and flagged
 * cancelled_for_break (migration 281), so that ending the break sooner
 * restores exactly the sessions the break took away — never one the tutor
 * cancelled for another reason.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { notifyInApp, sendIfAllowed } from '@/lib/server/bookingRequestNotify';
import { renderEmail } from '@/lib/email/design';
import { classBreakState, type ClassBreakState } from '@/lib/classes/classBreak';

export const BREAK_CANCELLATION_NOTE = 'Class break';

type Occ = { id: string; scheduled_start_at: string };

function isMissingColumn(err: any): boolean {
  const code = String(err?.code ?? '');
  return code === '42703' || code === 'PGRST204' || /column .* does not exist|Could not find the/i.test(String(err?.message ?? ''));
}

/** The class's break, read separately so an environment without 281 degrades. */
export async function loadClassBreak(admin: SupabaseClient, groupId: string, now = new Date()): Promise<ClassBreakState> {
  for (const cols of ['paused_from, paused_until, enrolment_closed_until', 'enrolment_closed_until']) {
    const { data, error } = await admin.from('groups').select(cols).eq('id', groupId).maybeSingle();
    if (error) {
      if (isMissingColumn(error)) continue;
      break;
    }
    return classBreakState(data as any, now);
  }
  return classBreakState(null, now);
}

/**
 * Records (or moves) the break window on the class. Best effort without 281.
 * Returns whether it was stored, so a caller can refuse to report a break that
 * exists nowhere.
 */
export async function writeClassBreakWindow(
  admin: SupabaseClient,
  groupId: string,
  patch: { paused_from?: string | null; paused_until?: string | null }
): Promise<boolean> {
  const { error } = await admin.from('groups').update(patch).eq('id', groupId);
  if (error && !isMissingColumn(error)) console.error('[classBreak] could not record the break window:', error.message);
  return !error;
}

async function sessionIdsOf(admin: SupabaseClient, groupId: string): Promise<string[]> {
  const { data } = await admin.from('group_sessions').select('id').eq('group_id', groupId);
  return ((data ?? []) as Array<{ id: string }>).map((r) => r.id);
}

/**
 * Soft-cancels the class's upcoming occurrences that START inside
 * [from, until), and only those still in the future. Returns what it cancelled.
 */
export async function cancelOccurrencesInBreak(
  admin: SupabaseClient,
  params: { groupId: string; tutorId: string | null; from: string; until: string; now?: Date }
): Promise<Occ[]> {
  const now = params.now ?? new Date();
  const sessionIds = await sessionIdsOf(admin, params.groupId);
  if (sessionIds.length === 0) return [];
  const lower = new Date(Math.max(new Date(params.from).getTime(), now.getTime())).toISOString();

  const { data } = await admin
    .from('group_session_occurrences')
    .select('id, scheduled_start_at')
    .in('group_session_id', sessionIds)
    .neq('status', 'cancelled')
    .is('cancelled_at', null)
    .gte('scheduled_start_at', lower)
    .lt('scheduled_start_at', params.until)
    .limit(1000);
  const rows = (data ?? []) as Occ[];
  if (rows.length === 0) return [];

  const base = {
    status: 'cancelled',
    cancelled_at: now.toISOString(),
    cancelled_by: params.tutorId,
    cancellation_note: BREAK_CANCELLATION_NOTE,
  };
  const ids = rows.map((r) => r.id);
  let { error } = await admin
    .from('group_session_occurrences')
    .update({ ...base, cancelled_for_break: true })
    .in('id', ids);
  if (error && isMissingColumn(error)) {
    // 281 not applied: still cancel (the note marks them), restore falls back to the note.
    ({ error } = await admin.from('group_session_occurrences').update(base).in('id', ids));
  }
  if (error) {
    console.error('[classBreak] could not cancel sessions in the break:', error.message);
    return [];
  }
  return rows;
}

/**
 * Brings back the sessions the break cancelled that start at or after
 * `fromInstant` and are still in the future (the tutor is returning sooner).
 */
export async function restoreBreakOccurrences(
  admin: SupabaseClient,
  params: { groupId: string; fromInstant: string; now?: Date }
): Promise<Occ[]> {
  const now = params.now ?? new Date();
  const sessionIds = await sessionIdsOf(admin, params.groupId);
  if (sessionIds.length === 0) return [];
  const lower = new Date(Math.max(new Date(params.fromInstant).getTime(), now.getTime())).toISOString();

  const select = (flagged: boolean) => {
    let q = admin
      .from('group_session_occurrences')
      .select('id, scheduled_start_at')
      .in('group_session_id', sessionIds)
      .eq('status', 'cancelled')
      .gte('scheduled_start_at', lower)
      .limit(1000);
    q = flagged ? q.eq('cancelled_for_break', true) : q.eq('cancellation_note', BREAK_CANCELLATION_NOTE);
    return q;
  };
  let flagged = true;
  let { data, error } = await select(true);
  if (error && isMissingColumn(error)) {
    flagged = false;
    ({ data, error } = await select(false));
  }
  if (error) return [];
  const rows = (data ?? []) as Occ[];
  if (rows.length === 0) return [];

  const patch: Record<string, unknown> = {
    status: 'upcoming',
    cancelled_at: null,
    cancelled_by: null,
    cancellation_note: null,
    ...(flagged ? { cancelled_for_break: false } : {}),
  };
  const { error: upErr } = await admin.from('group_session_occurrences').update(patch).in('id', rows.map((r) => r.id));
  if (upErr) {
    console.error('[classBreak] could not restore sessions:', upErr.message);
    return [];
  }
  return rows;
}

/**
 * For schedule generators: sessions just created inside a running or
 * announced break are cancelled straight away (no notice — nobody was told
 * about them yet).
 */
export async function applyClassBreakToNewOccurrences(admin: SupabaseClient, groupId: string): Promise<void> {
  try {
    const b = await loadClassBreak(admin, groupId);
    // No recorded start (a legacy break): cancelling "from now" would take out
    // sessions that run before the break begins. Leave them alone.
    if (b.state === 'none' || !b.until || !b.from) return;
    const { data: g } = await admin.from('groups').select('tutor_id').eq('id', groupId).maybeSingle();
    await cancelOccurrencesInBreak(admin, {
      groupId,
      tutorId: (g as any)?.tutor_id ?? null,
      from: b.from,
      until: b.until,
    });
  } catch (e) {
    console.error('[classBreak] applyClassBreakToNewOccurrences failed:', e);
  }
}

/**
 * The refusal every new-join path returns while a class is on a break.
 * null = open. Never throws (a read failure leaves the class open, as the
 * enrol route always has).
 */
export async function classBreakRefusal(
  admin: SupabaseClient,
  groupId: string
): Promise<{ status: number; body: { error: string; code: 'CLASS_PAUSED'; until: string | null } } | null> {
  try {
    const b = await loadClassBreak(admin, groupId);
    if (!b.closedToNewStudents) return null;
    const when = b.until
      ? new Date(b.until).toLocaleDateString('en-TT', { day: 'numeric', month: 'long', timeZone: 'America/Port_of_Spain' })
      : null;
    return {
      status: 409,
      body: {
        error: when ? `This class is paused and not taking new students until ${when}.` : 'This class is paused and not taking new students.',
        code: 'CLASS_PAUSED',
        until: b.until,
      },
    };
  } catch {
    return null;
  }
}

function fmt(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-TT', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'America/Port_of_Spain' });
}

function appUrl(path: string): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL ?? 'https://myitutor.com').replace(/\/$/, '')}${path}`;
}

/**
 * Tells every enrolled student (approved members and enrolments) and their
 * linked parents that sessions were cancelled for the break, or brought back.
 * In-app always; email through sendIfAllowed (preferences apply).
 */
export async function notifyBreakSessions(
  admin: SupabaseClient,
  params: { groupId: string; kind: 'cancelled' | 'restored'; occurrences: Occ[]; until: string | null; from?: string | null }
): Promise<{ recipients: number }> {
  if (params.occurrences.length === 0) return { recipients: 0 };

  const { data: group } = await admin.from('groups').select('id, name, subject').eq('id', params.groupId).maybeSingle();
  const className = (group as any)?.name || (group as any)?.subject || 'Your class';

  const studentIds = new Set<string>();
  const { data: members } = await admin
    .from('group_members')
    .select('user_id')
    .eq('group_id', params.groupId)
    .in('status', ['approved', 'active']);
  for (const m of (members ?? []) as Array<{ user_id: string }>) if (m.user_id) studentIds.add(m.user_id);
  const { data: enrolments } = await admin
    .from('group_enrollments')
    .select('student_id')
    .eq('group_id', params.groupId)
    .in('status', ['SECURED', 'ACTIVE', 'GRACE', 'SUSPENDED']);
  for (const e of (enrolments ?? []) as Array<{ student_id: string }>) if (e.student_id) studentIds.add(e.student_id);
  if (studentIds.size === 0) return { recipients: 0 };

  const ids = [...studentIds];
  const { data: links } = await admin.from('parent_child_links').select('parent_id, child_id').in('child_id', ids);
  const parentOf = new Map<string, string[]>();
  for (const l of (links ?? []) as Array<{ parent_id: string; child_id: string }>) {
    parentOf.set(l.child_id, [...(parentOf.get(l.child_id) ?? []), l.parent_id]);
  }
  const allIds = [...new Set([...ids, ...[...parentOf.values()].flat()])];
  const { data: people } = await admin.from('profiles').select('id, email, full_name, display_name').in('id', allIds);
  const byId = new Map(((people ?? []) as any[]).map((p) => [p.id, p]));

  const sorted = [...params.occurrences].sort((a, b) => a.scheduled_start_at.localeCompare(b.scheduled_start_at));
  const n = sorted.length;
  const first = fmt(sorted[0]?.scheduled_start_at ?? null);
  const last = fmt(sorted[n - 1]?.scheduled_start_at ?? null);
  const range = n === 1 ? first : `${first} to ${last}`;
  const cancelled = params.kind === 'cancelled';
  // A break announced ahead of time is not "on a break" yet.
  const upcoming = Boolean(params.from) && new Date(params.from as string).getTime() > Date.now();
  const title = cancelled
    ? `${className}: ${n} session${n === 1 ? '' : 's'} cancelled for a class break`
    : `${className}: ${n} session${n === 1 ? '' : 's'} back on`;
  const message = cancelled
    ? `${range}. ${upcoming ? `The class has a break from ${fmt(params.from as string)}` : 'The class is on a break'}${params.until ? ` until ${fmt(params.until)}` : ''}; sessions after that go ahead as normal.`
    : `The break ends sooner. Sessions from ${first} are back on the schedule.`;

  const told = new Set<string>();
  let recipients = 0;
  const send = async (userId: string, isParent: boolean, childId: string | null) => {
    if (told.has(userId)) return;
    told.add(userId);
    const p = byId.get(userId);
    await notifyInApp(admin, {
      userId,
      type: 'tutor_cancelled_session',
      title,
      message,
      link: isParent ? '/parent/classes' : `/student/classes`,
      metadata: { groupId: params.groupId, classBreak: params.kind, occurrenceIds: sorted.map((o) => o.id) },
    });
    recipients += 1;
    if (!p?.email) return;
    const subject = title;
    const email = renderEmail({
      family: 'schedule-change',
      subject,
      heading: cancelled ? (upcoming ? `A break is coming up for ${className}` : `${className} is on a break`) : `${className} is back sooner`,
      intro: `Hi ${String(p.display_name || p.full_name || 'there').split(' ')[0]},`,
      eyebrow: cancelled ? 'Sessions cancelled' : 'Sessions restored',
      blocks: [
        {
          kind: 'details',
          rows: [
            { label: cancelled ? 'Cancelled' : 'Back on', value: `${n} session${n === 1 ? '' : 's'}`, strong: true },
            { label: 'Dates', value: range },
            ...(cancelled && params.until ? [{ label: 'Class resumes', value: fmt(params.until) }] : []),
          ],
        },
        { kind: 'paragraph', text: message },
      ],
      cta: { label: 'View class', href: appUrl(isParent ? '/parent/classes' : '/student/classes') },
    });
    await sendIfAllowed(admin, {
      userId,
      type: 'tutor_cancelled_session',
      childId,
      to: p.email,
      subject,
      html: email.html,
      text: email.text,
      emailType: cancelled ? 'class_break_sessions_cancelled' : 'class_break_sessions_restored',
    });
  };

  for (const sid of ids) {
    await send(sid, false, null).catch((e) => console.error('[classBreak] notify student failed:', e));
    for (const pid of parentOf.get(sid) ?? []) {
      await send(pid, true, sid).catch((e) => console.error('[classBreak] notify parent failed:', e));
    }
  }
  return { recipients };
}

/**
 * Break state for many classes at once (listings). Tiered so a schema without
 * 281 still reports breaks from enrolment_closed_until. Only classes on a
 * break (scheduled or active) are in the map.
 */
export async function loadClassBreaks(admin: SupabaseClient, groupIds: string[], now = new Date()): Promise<Map<string, ClassBreakState>> {
  const out = new Map<string, ClassBreakState>();
  if (groupIds.length === 0) return out;
  for (const cols of ['id, paused_from, paused_until, enrolment_closed_until', 'id, enrolment_closed_until']) {
    const { data, error } = await admin.from('groups').select(cols).in('id', groupIds);
    if (error) {
      if (isMissingColumn(error)) continue;
      return out;
    }
    for (const row of (data ?? []) as any[]) {
      const b = classBreakState(row, now);
      if (b.state !== 'none') out.set(row.id, b);
    }
    return out;
  }
  return out;
}
