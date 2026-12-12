import { NextRequest } from 'next/server';
import { authenticateUser, requireTutor } from '@/lib/api/groupAuth';
import { fail, ok } from '@/lib/api/http';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { loadTutorClasses } from '@/lib/tutor/classSummaries';
import { computeTutorSetup } from '@/lib/tutor/setupChecklist';

export const dynamic = 'force-dynamic';

/**
 * GET /api/tutor/home — everything the new tutor Home (canvas m06 / m07 /
 * m07b / d01) shows, for the signed-in tutor only. Every query is scoped to
 * this tutor's own classes or rows: this runs on the service client, which
 * bypasses RLS, so a missing scope here is a leak (the old /api/tutor/dashboard
 * had exactly that bug).
 *
 * Nothing here is invented. A figure with no source is left out of the
 * payload rather than shown as zero — the canvas's "Time saved" is one.
 */

/** Billing states where a family's payment did not go through. */
const FAILED_STATES = ['GRACE', 'SUSPENDED', 'ACTIVATION_FAILED'];

const AST_OFFSET_MS = 4 * 60 * 60 * 1000; // AST is UTC-4, no DST.

/** Monday 00:00 AST of the current week, as a UTC instant. */
function astWeekStart(now: Date): Date {
  const ast = new Date(now.getTime() - AST_OFFSET_MS);
  const dow = ast.getUTCDay(); // 0 = Sunday
  const back = (dow + 6) % 7; // days since Monday
  const mondayAst = Date.UTC(ast.getUTCFullYear(), ast.getUTCMonth(), ast.getUTCDate() - back);
  return new Date(mondayAst + AST_OFFSET_MS);
}

function firstName(p: any): string {
  const n = (p?.display_name || p?.full_name || '').trim();
  if (!n) return 'A student';
  const parts = n.split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
}

export async function GET(_req: NextRequest) {
  try {
    const user = await authenticateUser();
    if (!user) return fail('Unauthorized', 401);
    if (!(await requireTutor(user.id))) return fail('Tutor role required', 403);

    const db = getServiceClient();
    const now = new Date();
    const nowIso = now.toISOString();
    const weekStart = astWeekStart(now);
    const weekStartIso = weekStart.toISOString();

    const { data: profile } = await db
      .from('profiles')
      .select('full_name, display_name, avatar_url, bio')
      .eq('id', user.id)
      .single();

    const {
      groups,
      ids,
      upcoming,
      enrolments,
      seated,
      seatsByGroup,
      studentIds,
      summaries,
    } = await loadTutorClasses(db, user.id, now, {
      enrolmentSelect:
        'id, group_id, student_id, status, enrolled_at, plan_price_ttd, grace_period_ends_at, pause_reason, pause_start, pause_end, paused_at, student:profiles!student_id(full_name, display_name)',
    });

    const groupName = (gid: string) => groups.find((g: any) => g.id === gid)?.name ?? 'your class';

    // ── Next 1:1 lesson ──────────────────────────────────────────────────
    const { data: nextOneToOne } = await db
      .from('sessions')
      .select('id, scheduled_start_at, scheduled_end_at, status, student:profiles!student_id(full_name, display_name)')
      .eq('tutor_id', user.id)
      .in('status', ['SCHEDULED', 'JOIN_OPEN'])
      .gte('scheduled_end_at', nowIso)
      .order('scheduled_start_at', { ascending: true })
      .limit(1);

    const firstGroupOcc = (upcoming ?? [])[0] as any;
    const firstOne = (nextOneToOne ?? [])[0] as any;
    let next: null | {
      kind: 'class' | 'lesson';
      href: string;
      title: string;
      start: string;
      end: string;
      students: number | null;
      seats: number | null;
    } = null;
    if (firstGroupOcc && (!firstOne || firstGroupOcc.scheduled_start_at <= firstOne.scheduled_start_at)) {
      const gid = firstGroupOcc.session.group_id;
      const g = groups.find((x: any) => x.id === gid);
      next = {
        kind: 'class',
        href: `/tutor/classes/${gid}`,
        title: g?.name ?? firstGroupOcc.session.title ?? 'Class',
        start: firstGroupOcc.scheduled_start_at,
        end: firstGroupOcc.scheduled_end_at,
        students: seatsByGroup.get(gid) ?? 0,
        seats: g?.max_students ?? null,
      };
    } else if (firstOne) {
      next = {
        kind: 'lesson',
        href: `/tutor/sessions/${firstOne.id}`,
        title: `1:1 with ${firstName(firstOne.student)}`,
        start: firstOne.scheduled_start_at,
        end: firstOne.scheduled_end_at,
        students: 1,
        seats: null,
      };
    }

    // ── Needs your attention ─────────────────────────────────────────────
    type Action = { id: string; tone: 'danger' | 'warn' | 'info'; tag: string; title: string; detail: string; href: string; cta: string };
    const actions: Action[] = [];

    for (const e of enrolments.filter((x: any) => FAILED_STATES.includes(x.status))) {
      const who = firstName((e as any).student);
      const price = Number((e as any).plan_price_ttd ?? 0);
      actions.push({
        id: `pay-${e.id}`,
        tone: 'danger',
        tag: 'Needs action',
        title: `Payment failed · ${who}`,
        detail:
          e.status === 'GRACE'
            ? `${price > 0 ? `TT$${price.toLocaleString('en-US')} ` : ''}could not be charged for ${groupName(e.group_id)}. They keep access until the grace period ends.`
            : `${price > 0 ? `TT$${price.toLocaleString('en-US')} ` : ''}could not be charged. Their access to ${groupName(e.group_id)} is on hold.`,
        href: `/tutor/classes/${e.group_id}`,
        cta: 'View class',
      });
    }

    // A class on a tutor break has no sessions on purpose; it is not a fault.
    for (const g of summaries.filter((x) => x.state === 'fix')) {
      actions.push({
        id: `sched-${g.id}`,
        tone: 'warn',
        tag: 'Fix',
        title: `${g.name} has no upcoming session`,
        detail: "Add one so no family pays for a class that isn't running.",
        href: `/tutor/classes/${g.id}`,
        cta: 'Add session',
      });
    }

    const { data: pendingMembers } = await db
      .from('group_members')
      .select('id, group_id, user:profiles!user_id(full_name, display_name)')
      .in('group_id', ids)
      .eq('status', 'pending');
    for (const m of pendingMembers ?? []) {
      actions.push({
        id: `req-${m.id}`,
        tone: 'info',
        tag: 'Request',
        title: `${firstName((m as any).user)} asked to join`,
        detail: groupName((m as any).group_id),
        href: `/tutor/classes/${(m as any).group_id}`,
        cta: 'Review',
      });
    }

    // One-on-one lesson requests waiting for this tutor's answer. Scoped by
    // tutor_id; the answer itself happens on /tutor/bookings/[id].
    const { data: pendingBookings } = await db
      .from('bookings')
      .select('id, student_id, requested_start_at')
      .eq('tutor_id', user.id)
      .eq('status', 'PENDING')
      .order('requested_start_at', { ascending: true })
      .limit(10);
    if (pendingBookings?.length) {
      const { data: who } = await db
        .from('profiles')
        .select('id, full_name, display_name')
        .in('id', Array.from(new Set(pendingBookings.map((b: any) => b.student_id))));
      const byId = new Map((who ?? []).map((p: any) => [p.id, p]));
      for (const b of pendingBookings as any[]) {
        const at = b.requested_start_at ? new Date(b.requested_start_at) : null;
        actions.push({
          id: `book-${b.id}`,
          tone: 'info',
          tag: 'Request',
          title: `${firstName(byId.get(b.student_id))} asked for a lesson`,
          detail: at
            ? at.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'America/Port_of_Spain' })
            : 'One-on-one',
          href: `/tutor/bookings/${b.id}`,
          cta: 'Review',
          ...(at && at.getTime() < now.getTime() ? { detail: 'The requested time has passed', cta: 'Open' } : {}),
        });
      }
    }

    // A student or parent asked for feedback. The in-app notification goes out
    // when they ask (app/api/feedback/requests); this is the same fact where the
    // tutor looks for what needs them. href opens the give-feedback sheet.
    // Failure here must never take the Home screen down, so it is best-effort.
    try {
      const { data: openFeedback } = await db
        .from('feedback_requests')
        .select('id, child_id, requested_at, requester_role')
        .eq('tutor_id', user.id)
        .eq('status', 'open')
        .order('requested_at', { ascending: false })
        .limit(10);
      if (openFeedback?.length) {
        const { data: kids } = await db
          .from('profiles')
          .select('id, full_name, display_name')
          .in('id', Array.from(new Set(openFeedback.map((f: any) => f.child_id))));
        const kidById = new Map((kids ?? []).map((p: any) => [p.id, p]));
        for (const f of openFeedback as any[]) {
          const when = f.requested_at
            ? new Date(f.requested_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'America/Port_of_Spain' })
            : null;
          actions.push({
            id: `fb-${f.id}`,
            tone: 'info',
            tag: 'Feedback',
            title: `Feedback for ${firstName(kidById.get(f.child_id))}`,
            detail: `${f.requester_role === 'parent' ? 'Parent asked' : 'Student asked'}${when ? ` ${when}` : ''}`,
            href: `/tutor/clients?feedback=${f.child_id}`,
            cta: 'Write',
          });
        }
      }
    } catch (e) {
      console.error('[tutor/home] feedback requests:', e);
    }

    // ── Unread messages (the Messages badge and the inbox teaser) ────────
    // From the messaging read function (get_inbox, migration 293) as the
    // tutor: one call, unread counted from their read time. Nothing here reads
    // the messages table directly any more.
    const userDb = await getServerClient();
    const { data: inbox } = await userDb.rpc('get_inbox', { p_limit: 50 });
    const inboxRows = (inbox ?? []) as Array<{
      id: string;
      last_message_at: string | null;
      last_message_preview: string | null;
      other_display_name: string | null;
      other_full_name: string | null;
      unread_count: number;
    }>;
    const unreadByConv = new Map<string, number>();
    for (const r of inboxRows) if (r.unread_count > 0) unreadByConv.set(r.id, r.unread_count);

    const messages = inboxRows
      .filter((r) => r.unread_count > 0)
      .slice(0, 3)
      .map((r) => ({
        id: r.id,
        name: firstName({ display_name: r.other_display_name, full_name: r.other_full_name }),
        preview: r.last_message_preview ?? '',
        at: r.last_message_at,
        unread: r.unread_count,
        href: `/tutor/messages/${r.id}`,
      }));
    const unreadMessages = Array.from(unreadByConv.values()).reduce((a, b) => a + b, 0);

    // ── This week (Mon–Sun, AST) ─────────────────────────────────────────
    const { data: weekSubs } = await db
      .from('subscription_payments')
      .select('amount_ttd')
      .in('group_id', ids)
      .eq('status', 'PAID')
      .gte('paid_at', weekStartIso);
    const { data: weekOneToOne } = await db
      .from('sessions')
      .select('charge_amount_ttd, status, scheduled_end_at, charged_at')
      .eq('tutor_id', user.id)
      .or(`charged_at.gte.${weekStartIso},scheduled_end_at.gte.${weekStartIso}`);
    const collected =
      (weekSubs ?? []).reduce((a: number, r: any) => a + Number(r.amount_ttd ?? 0), 0) +
      (weekOneToOne ?? [])
        .filter((s: any) => s.charged_at && s.charged_at >= weekStartIso)
        .reduce((a: number, r: any) => a + Number(r.charge_amount_ttd ?? 0), 0);

    const newStudents = new Set(
      seated.filter((e: any) => e.enrolled_at && e.enrolled_at >= weekStartIso).map((e: any) => e.student_id)
    ).size;

    // Group occurrence status never leaves 'upcoming', so "taught" is
    // "ended this week and not cancelled".
    const { count: groupTaught } = await db
      .from('group_session_occurrences')
      .select('id, session:group_sessions!inner(group_id)', { count: 'exact', head: true })
      .in('session.group_id', ids)
      .is('cancelled_at', null)
      .gte('scheduled_end_at', weekStartIso)
      .lte('scheduled_end_at', nowIso);
    const oneToOneTaught = (weekOneToOne ?? []).filter(
      (s: any) => s.status === 'COMPLETED' && s.scheduled_end_at >= weekStartIso && s.scheduled_end_at <= nowIso
    ).length;

    // ── Classes (Home shows a few; Classes shows all) ────────────────────
    const classes = summaries.slice(0, 4);

    // ── Setup checklist (m07 / m07b) ─────────────────────────────────────
    // Computed from real rows on every load (lib/tutor/setupChecklist.ts), so
    // a finished item never comes back. Only the not-done items are drawn.
    const setup = await computeTutorSetup(db, user.id);

    // 1:1 students count as students too: anyone with a 1:1 session booked
    // with this tutor, past or upcoming, that wasn't cancelled.
    const { data: oneToOneRows } = await db
      .from('sessions')
      .select('student_id')
      .eq('tutor_id', user.id)
      .neq('status', 'CANCELLED')
      .limit(500);
    const allStudents = new Set<string>(seated.map((e: any) => e.student_id));
    for (const r of oneToOneRows ?? []) if ((r as any).student_id) allStudents.add((r as any).student_id);

    return ok({
      name: (profile?.display_name || profile?.full_name || '').trim().split(/\s+/)[0] || null,
      next,
      actions,
      messages,
      unreadMessages,
      week: {
        start: weekStartIso,
        collected: Math.round(collected * 100) / 100,
        newStudents,
        lessonsTaught: (groupTaught ?? 0) + oneToOneTaught,
      },
      classes,
      totalClasses: groups.length,
      // Added-by-username students count too (lib/tutor/classSummaries), and so
      // do seated and 1:1 students, so a tutor with only those is not stuck on
      // the setup screen.
      totalStudents: new Set<string>([...studentIds, ...allStudents]).size,
      setup,
    });
  } catch (error: any) {
    return fail(error?.message ?? 'Internal server error', 500);
  }
}
