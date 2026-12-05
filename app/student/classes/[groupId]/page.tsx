'use client';

import { useEffect, useMemo, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft, Video, MessageCircle, Paperclip, Bell, Link as LinkIcon, MessageSquare, Globe, Check as CheckIcon,
  Calendar as CalendarIcon, Users, Pin, ExternalLink, Star, Download,
  Clock, Check, X, ShieldAlert, Ban, CreditCard, MapPin,
} from 'lucide-react';
import { useProfile } from '@/lib/hooks/useProfile';
import { supabase } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { CommentSection } from '@/components/ratings/CommentSection';
import { occurrenceTitle } from '@/lib/utils/scheduleFormat';
import WhatsAppJoinButton from '@/components/groups/student/WhatsAppJoinButton';

/* ─── Types ──────────────────────────────────────────── */

type Group = {
  id: string;
  name: string;
  subject: string | null;
  tutor_id: string;
  tutor: { full_name: string | null; display_name: string | null } | null;
  primary_channel: string | null;
  enrollment_count: number;
  tutor_rating: number | null;
  whatsapp_link: string | null;
  google_classroom_link: string | null;
  // Migration 242. The class GET already gates the street address by
  // venue_visibility, so whatever arrives here is what this viewer may see.
  class_format: 'online' | 'physical' | 'hybrid';
  venue: {
    id: string;
    name: string;
    region: { id: string; name: string } | null;
    address_line: string | null;
    access_instructions: string | null;
    arrival_notes: string | null;
    /** True when there IS an address and this viewer may not see it yet. */
    address_hidden?: boolean;
  } | null;
  /** Which seat this student holds, when the API could tell us. */
  my_seat_type: 'online' | 'physical' | null;
};

type Tab = 'stream' | 'sessions' | 'members' | 'whatsapp' | 'classroom';
/**
 * 'lapsed' is NOT a variety of 'banned', though the member row looks identical.
 *
 * The secure-spot lapse cron sets group_members.status = 'removed', which is
 * the same value a tutor removing a student writes. Read as a removal it
 * produced "You have been removed from this class. If a refund is due, it will
 * be processed by the admin." for someone whose paid month had simply run out —
 * an accusation, an irrelevant refund, and no way back in. It is told apart by
 * the enrolment, not the member row: see lapsed_secure_spot on the class API.
 */
type MembershipState = 'active' | 'suspended' | 'banned' | 'lapsed';

type StreamPost = {
  id: string;
  kind: 'announcement' | 'attachment' | 'link';
  title: string;
  body: string;
  at: string;
  pinned?: boolean;
  attachmentName?: string | null;
  attachmentUrl?: string | null;
  linkUrl?: string | null;
};

type Session = {
  id: string;
  sessionId: string;
  date: string;
  durationMin: number;
  topic: string;
  // 'late' is its own answer, not a shade of attended. A student looking at
  // their own record needs to see what the tutor actually wrote down.
  attendance: 'attended' | 'late' | 'missed' | 'pending';
};

type Member = {
  id: string;
  name: string;
  initials: string;
  joined: string;
  self?: boolean;
};

/* ─── Color helper — maps subject → iTutor CSS color variable ─────── */

function subjectColor(subject: string | null): string {
  const s = (subject || '').toLowerCase();
  if (s.includes('math'))                          return 'coral';
  if (s.includes('physics'))                       return 'sky';
  if (s.includes('english') || s.includes('lit'))  return 'lavender';
  if (s.includes('bio'))                           return 'brand';
  if (s.includes('chem'))                          return 'peach';
  if (s.includes('econ') || s.includes('account')) return 'peach';
  if (s.includes('sea'))                           return 'lavender';
  if (s.includes('info') || s.includes('it'))      return 'sky';
  return 'brand';
}

function subjectEmoji(subject: string | null): string {
  const s = (subject || '').toLowerCase();
  if (s.includes('math'))    return '📐';
  if (s.includes('physics')) return '⚛️';
  if (s.includes('chem'))    return '🧪';
  if (s.includes('bio'))     return '🧬';
  if (s.includes('english')) return '📚';
  if (s.includes('history')) return '📜';
  if (s.includes('econ') || s.includes('account')) return '📊';
  if (s.includes('sea'))     return '✏️';
  if (s.includes('info') || s.includes('it')) return '💻';
  return '📖';
}

function initials(name: string) {
  return (name || '?').split(' ').map(p => p[0]).join('').slice(0, 2).toUpperCase();
}

function fmtJoined(dateStr: string) {
  return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

/** A release_date is a bare YYYY-MM-DD; parsed as-is it lands a day early west of UTC. */
function fmtLapseDate(iso: string) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-TT', {
    day: 'numeric', month: 'long', year: 'numeric',
  });
}

/* ─── Pill (sessions status badge) ──────────────────── */

function Pill({ tone, icon: Icon, label }: { tone: 'emerald' | 'rose' | 'amber' | 'slate'; icon?: React.ComponentType<{ className?: string }>; label: string }) {
  const cls = {
    emerald: 'bg-emerald-100 text-emerald-700',
    rose:    'bg-rose-100 text-rose-700',
    amber:   'bg-amber-100 text-amber-800',
    slate:   'bg-muted text-muted-foreground',
  }[tone];
  return (
    <span className={cn('inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider px-2 py-1 rounded-full', cls)}>
      {Icon && <Icon className="size-3" />} {label}
    </span>
  );
}

/* ─── Main page ──────────────────────────────────────── */

export default function EnrolledClassPage({ params }: { params: { groupId: string } }) {
  const { profile, loading: profileLoading } = useProfile();
  const router = useRouter();
  const { groupId } = params;

  const [group, setGroup] = useState<Group | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('stream');
  const [memberState, setMemberState] = useState<MembershipState>('active');
  const [rawMemberStatus, setRawMemberStatus] = useState<string | null>(null);
  const [actionReason, setActionReason] = useState<string | null>(null);
  const [suspendedUntil, setSuspendedUntil] = useState<Date | null>(null);
  const [nextMeetingLink, setNextMeetingLink] = useState<string | null>(null);
  // The date their paid first month covered them to, and the price of carrying
  // on. Both only set when this viewer's secure-spot place has lapsed.
  const [lapsedUntil, setLapsedUntil] = useState<string | null>(null);
  const [monthlyPrice, setMonthlyPrice] = useState<number | null>(null);
  const [resubmitting, setResubmitting] = useState(false);
  const [resubError, setResubError] = useState<string | null>(null);

  // One class link for the whole page: the header Join and every Sessions row
  // read this, so a link the tutor changes reaches both at once. Called above
  // the early returns (hooks can't be conditional) and switched on only once
  // the class has loaded and this viewer may use it; memberState starts at
  // 'active', so the group check is what keeps it quiet during the first load.
  const classLink = useClassLink(groupId, nextMeetingLink, !!group && memberState === 'active');

  useEffect(() => {
    if (profileLoading) return;
    if (!profile) { router.push('/login'); return; }
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, profile, profileLoading]);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch(`/api/groups/${groupId}`, { cache: 'no-store' });
      if (!res.ok) { setLoading(false); return; }
      const payload = await res.json();
      const grp = payload?.group ?? payload?.data?.group;
      if (!grp) { setLoading(false); return; }

      const membership = grp.current_user_membership;
      // A paid class enrols through /subscribe, which writes group_enrollments
      // and does not always leave a group_members row. A live paid enrolment
      // is access in its own right (the API resolves it into
      // viewer_membership.enrolled), so a missing roster row must not read as
      // "removed" for someone who is paying. Only a missing row is overridden:
      // an explicit banned/rejected/suspended row is the tutor's decision, and
      // a 'removed' row stays removed unless the enrolment is genuinely live
      // (ACTIVE/GRACE) — a lapsed secure-spot place is COMPLETED, not live.
      const liveEnrolment = grp.viewer_membership?.enrolled === true;
      const enrolStatus = grp.viewer_membership?.enrollment_status ?? null;
      const paidAccess =
        liveEnrolment &&
        (!membership || (membership.status === 'removed' && (enrolStatus === 'ACTIVE' || enrolStatus === 'GRACE')));

      setRawMemberStatus(paidAccess ? 'active' : (membership?.status ?? null));
      // Default to 'removed' (not 'active') when no membership row exists and
      // there is no paid enrolment — a missing row means the student is not a
      // current member and must not receive class access by default.
      const s = paidAccess ? 'active' : (membership?.status ?? 'removed');
      // Check if suspension has expired
      const suspUntil = membership?.suspended_until ? new Date(membership.suspended_until) : null;
      const suspExpired = suspUntil && suspUntil <= new Date();

      // Only 'removed' and a missing row can be a lapse. An explicit 'banned'
      // or 'rejected' is the tutor's decision and outranks it — a student who
      // preordered and was later banned must still be told they were banned.
      const lapse = grp.viewer_membership?.lapsed_secure_spot ?? null;
      const lapsed = !!lapse && (s === 'removed' || !membership);
      setLapsedUntil(lapsed ? (lapse.release_date ?? null) : null);
      setMonthlyPrice(
        typeof grp.price_monthly === 'number' ? grp.price_monthly : Number(grp.price_monthly) || null
      );

      setMemberState(
        (s === 'suspended' || s === 'suspended_payment') && !suspExpired ? 'suspended'
        : lapsed ? 'lapsed'
        : s === 'banned' || s === 'removed' || s === 'rejected' ? 'banned'
        : s === 'approved' || s === 'active' || s === 'invited' ? 'active'
        : 'banned'
      );
      if (membership?.action_reason) setActionReason(membership.action_reason);
      if (suspUntil && !suspExpired) setSuspendedUntil(suspUntil);

      const enrollmentCount = grp.enrollment_count ?? grp.member_count ?? 0;
      const avgRating = typeof grp.average_rating === 'number' && grp.average_rating > 0
        ? grp.average_rating
        : null;

      // One durable class link (groups.meeting_link) — shown whenever present,
      // never gated on whether a session happens to be upcoming.
      setNextMeetingLink(grp.meeting_link ?? null);

      const tutorObj = Array.isArray(grp.tutor) ? grp.tutor[0] : grp.tutor;
      const tutor = tutorObj
        ? {
            full_name: tutorObj.full_name ?? null,
            display_name: tutorObj.display_name ?? tutorObj.full_name ?? null,
          }
        : null;

      setGroup({
        id: grp.id,
        name: grp.name,
        subject: grp.subject ?? null,
        tutor_id: grp.tutor_id,
        tutor,
        primary_channel: grp.primary_channel ?? null,
        enrollment_count: enrollmentCount,
        tutor_rating: avgRating,
        whatsapp_link: grp.whatsapp_link ?? grp.whatsapp_url ?? null,
        google_classroom_link: grp.google_classroom_link ?? null,
        class_format: grp.class_format === 'physical' || grp.class_format === 'hybrid' ? grp.class_format : 'online',
        venue: grp.venue ?? null,
        my_seat_type: grp.viewer_membership?.seat_type ?? null,
      });
    } catch (err) {
      console.error('[EnrolledClassPage]', err);
    } finally {
      setLoading(false);
    }
  }

  /**
   * Start the subscription that brings a lapsed place back.
   *
   * The same endpoint the "Continue this class" prompt uses before the month
   * runs out — there is no separate rejoin product, and sending them to the
   * marketplace to find their own class again would be the long way round to
   * the identical checkout.
   */
  async function resubscribe() {
    setResubmitting(true);
    setResubError(null);
    try {
      const res = await fetch(`/api/groups/${groupId}/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (data.checkout_url) { window.location.href = data.checkout_url; return; }
      // Their parent holds the card. The request is raised and waiting — not a
      // failure, and saying "try again" would have them raise a second one.
      if (data.parent_approval_required) {
        setResubError('Sent to your parent — rejoining this class is theirs to approve.');
        return;
      }
      setResubError(data.error || 'Could not start your subscription. Please try again.');
    } catch {
      setResubError('Could not start your subscription — check your connection.');
    } finally {
      setResubmitting(false);
    }
  }

  if (loading || profileLoading) {
    return <div className="flex justify-center py-32"><div className="animate-spin rounded-full h-10 w-10 border-b-2 border-brand" /></div>;
  }

  if (!group) {
    return (
      <div className="max-w-md mx-auto text-center py-20">
        <h1 className="text-2xl font-bold text-ink">Class not found</h1>
        <Link href="/student/classes" className="mt-4 inline-block text-brand-deep font-semibold">← My Classes</Link>
      </div>
    );
  }

  const color = subjectColor(group.subject);
  const emoji = subjectEmoji(group.subject);
  const tutorName = group.tutor?.display_name || group.tutor?.full_name || 'Your Tutor';
  const blocked = memberState !== 'active';

  const bannerStyle = {
    background: `linear-gradient(135deg, color-mix(in oklab, var(--${color}) 50%, white), color-mix(in oklab, var(--${color}) 20%, white))`,
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Back link + Leave */}
      <div className="flex items-center justify-between">
        <Link href="/student/classes"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-ink">
          <ArrowLeft className="size-4" /> All classes
        </Link>
        {/* Leave available when active OR suspended */}
        {(memberState === 'active' || memberState === 'suspended') && <LeaveClassButton groupId={groupId} />}
      </div>

      {/* Banner */}
      <div className="rounded-3xl p-6 lg:p-8 relative overflow-hidden" style={bannerStyle}>
        <div className="flex flex-wrap items-start gap-4">
          <div className="text-4xl sm:text-5xl leading-none select-none shrink-0">{emoji}</div>
          {/* basis-56, not bare flex-1: with a zero basis this column shrank to
              whatever the join button left over — about 68px on a 400px phone,
              which broke the title to one word per line — instead of pushing
              the button onto its own row. The basis makes the line wrap. */}
          <div className="flex-1 min-w-0 basis-56">
            <div className="text-xs uppercase tracking-wider text-ink/70 font-bold">
              {group.subject || 'General'} · Group class
            </div>
            <h1 className="text-2xl lg:text-3xl font-bold text-ink mt-1 leading-tight break-words">{group.name}</h1>
            <div className="text-sm text-ink/80 mt-1 inline-flex items-center gap-1.5">
              with {tutorName}
              {group.tutor_rating !== null && (
                <>
                  <Star className="size-3.5 fill-amber-500 text-amber-500" />
                  <span className="font-semibold">{group.tutor_rating!.toFixed(1)}</span>
                </>
              )}
            </div>
          </div>
          {!blocked && (
            <JoinSessionButton link={classLink.link} checking={classLink.checking} />
          )}
        </div>
      </div>

      {/* Secure-spot month ran out — the one blocked state that is nobody's fault */}
      {memberState === 'lapsed' && (
        <div className="rounded-2xl border border-brand/30 bg-brand-soft/50 p-5 flex flex-col sm:flex-row sm:items-start gap-4">
          <div className="size-12 rounded-xl bg-brand/15 grid place-items-center shrink-0">
            <CreditCard className="size-5 text-brand-deep" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="font-bold text-ink">Your paid month has ended</div>
            <p className="text-sm text-muted-foreground mt-0.5">
              You secured your spot in <strong className="text-ink">{group.name}</strong> and paid for
              your first month{lapsedUntil ? <>, which ran until <strong className="text-ink">{fmtLapseDate(lapsedUntil)}</strong></> : null}.
              {' '}Nothing was charged after that, so your place was released. Subscribe to pick the
              class back up.
            </p>
            {resubError && <p className="text-sm font-semibold text-rose-700 mt-2">{resubError}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                onClick={resubscribe}
                disabled={resubmitting}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-brand text-white text-sm font-semibold hover:bg-brand-deep transition disabled:opacity-60">
                <CreditCard className="size-3.5" />
                {resubmitting
                  ? 'Starting…'
                  : monthlyPrice && monthlyPrice > 0
                    ? `Subscribe — TT$${monthlyPrice} a month`
                    : 'Subscribe to continue'}
              </button>
              <Link href="/student/classes"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-border text-sm font-semibold text-ink hover:bg-muted transition">
                My Classes
              </Link>
            </div>
            <p className="text-xs text-muted-foreground mt-2">Cancel any time. Your tutor keeps your seat as long as you&apos;re subscribed.</p>
          </div>
        </div>
      )}

      {/* Suspended */}
      {memberState === 'suspended' && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="size-12 rounded-xl bg-amber-100 grid place-items-center shrink-0">
            <ShieldAlert className="size-5 text-amber-700" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="font-bold text-amber-900">You're suspended from this class</div>
            <p className="text-sm text-amber-800 mt-0.5">
              <strong>{tutorName}</strong> has paused your access. You can still see the class info but can't join sessions or view new posts.
            </p>
            {suspendedUntil && (
              <p className="text-sm text-amber-900 mt-1.5 font-semibold">
                Access restores: {suspendedUntil.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} at {suspendedUntil.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
              </p>
            )}
            {actionReason && (
              <p className="text-sm text-amber-900 mt-1 font-medium">Reason: "{actionReason}"</p>
            )}
          </div>
          <button className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 shrink-0">
            <CreditCard className="size-4" /> Settle balance
          </button>
        </div>
      )}

      {/* Removed / Banned */}
      {memberState === 'banned' && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 flex flex-col sm:flex-row sm:items-start gap-4">
          <div className="size-12 rounded-xl bg-rose-100 grid place-items-center shrink-0">
            <Ban className="size-5 text-rose-700" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="font-bold text-rose-900">
              {rawMemberStatus === 'banned' ? "You've been banned from this class" : "You no longer have access to this class"}
            </div>
            <p className="text-sm text-rose-800 mt-0.5">
              {rawMemberStatus === 'banned'
                ? <><strong>{tutorName}</strong> has permanently removed you from <strong>{group.name}</strong>. You can&apos;t rejoin or request access.</>
                : <>You have been removed from <strong>{group.name}</strong>. If a refund is due, it will be processed by the admin.</>}
            </p>
            {actionReason && (
              <p className="text-sm text-rose-900 mt-2 font-medium">Reason: "{actionReason}"</p>
            )}
            <p className="text-xs text-rose-700 mt-2">If you think this was a mistake, contact iTutor support.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <a href="mailto:support@myitutor.com?subject=Class ban dispute" className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700">
                Contact support
              </a>
              <Link href="/student/find-tutors"
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 text-xs font-semibold hover:bg-rose-100">
                Find another tutor
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Tabs + content */}
      {!blocked && (
        <>
          <div className="border-b border-border flex items-center gap-6 overflow-x-auto scrollbar-hide">
            {([
              { key: 'stream'    as const, label: 'Stream',     icon: MessageCircle },
              { key: 'sessions'  as const, label: 'Sessions',   icon: CalendarIcon },
              { key: 'members'   as const, label: 'Members',    icon: Users },
              ...(group.whatsapp_link ? [{ key: 'whatsapp'  as const, label: 'WhatsApp',   icon: MessageSquare }] : []),
              ...(group.google_classroom_link ? [{ key: 'classroom' as const, label: 'Classroom',  icon: Globe }] : []),
            ]).map((t) => {
              const Icon = t.icon;
              return (
                <button key={t.key} onClick={() => setTab(t.key)}
                  className={cn('relative pb-3 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap',
                    tab === t.key ? 'text-brand-deep' : 'text-muted-foreground hover:text-ink')}>
                  <Icon className="size-4" /> {t.label}
                  {tab === t.key && <span className="absolute -bottom-px left-0 right-0 h-0.5 rounded-full bg-brand" />}
                </button>
              );
            })}
          </div>

          {tab === 'stream'    && <StreamTab   groupId={groupId} group={group} tutorName={tutorName} />}
          {tab === 'sessions'  && <SessionsTab groupId={groupId} userId={profile!.id} group={group} meetingLink={classLink.link} />}
          {tab === 'members'   && <MembersTab  groupId={groupId} userId={profile!.id} />}
          {tab === 'whatsapp'  && <ExternalChannelTab groupId={groupId} platform="whatsapp"  url={group.whatsapp_link!} tutorName={tutorName} />}
          {tab === 'classroom' && <ExternalChannelTab groupId={groupId} platform="classroom" url={group.google_classroom_link!} tutorName={tutorName} />}

          {/* Ratings & reviews — enrolled students rate the class across the three
              categories here; the form self-gates on enrolment + 30-day tenure. */}
          {tab === 'stream' && (
            <div className="pt-4 mt-2 border-t border-border">
              <CommentSection
                targetKind="class"
                targetId={groupId}
                viewerLoggedIn
                viewerIsOwnerTutor={false}
                activeRatingFilter={null}
                onClearFilter={() => {}}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ─── Class link ─────────────────────────────────────── */

function useClassLink(groupId: string, initialLink: string | null, enabled: boolean) {
  // The group payload is read once at page load, so a link the tutor
  // generates afterwards would leave Join stuck on "Link not ready yet"
  // until a full refresh — which is what it did. It also went dead if the
  // group query fell back to a select tier without meeting_link.
  //
  // GET /api/groups/[id]/meeting-link is the authoritative, membership-gated
  // source, so ask it directly whenever the payload didn't carry a link, and
  // re-check periodically while the page is open.
  //
  // The poll used to stop at the first link it saw. That was fine while the
  // only link was a Meet room minted once and reused, but a tutor can now
  // paste their own link, swap it for another, or switch the class back to
  // generated Meet links (which clears the saved one until the next Join
  // mints a fresh room). A student who opened the page before class would
  // keep the old URL and land in a room nobody is in. So the poll keeps
  // running and whatever the server says now wins: a new URL replaces the
  // old one, and a 404/403 (no link any more, or this viewer may no longer
  // have it) takes Join back to its disabled state. Network errors and
  // other statuses change nothing, so a flaky connection can't hide a link
  // that is still good.
  //
  // This lives on the page, not in the button, because the Sessions rows
  // used to read the link once from GET /sessions and kept the old URL
  // after the header had picked up the new one. One poller, one link.
  const [link, setLink] = useState<string | null>(enabled ? initialLink : null);
  const [checking, setChecking] = useState(false);

  // The page reloads the group payload when the profile changes; adopt what
  // it carried rather than keep a value from the previous load. A viewer who
  // may no longer join gets nothing, whatever the payload said.
  useEffect(() => {
    setLink(enabled ? initialLink : null);
  }, [initialLink, enabled]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // A request slower than the interval must not stack a second one behind
    // it; on a bad connection that is how a poll turns into a queue.
    let inFlight = false;

    const check = async () => {
      if (inFlight) return;
      inFlight = true;
      setChecking(true);
      try {
        const res = await fetch(`/api/groups/${groupId}/meeting-link`, {
          cache: 'no-store',
        });
        if (cancelled) return;
        if (res.ok) {
          const d = await res.json();
          if (!cancelled && typeof d?.join_url === 'string' && d.join_url) setLink(d.join_url);
        } else if (res.status === 404 || res.status === 403) {
          setLink(null);
        }
      } catch {
        /* offline or a transient failure — keep whatever we already have */
      } finally {
        inFlight = false;
        if (!cancelled) setChecking(false);
      }
    };

    // The payload already answered for this moment when it carried a link,
    // so only ask straight away when it didn't.
    if (!initialLink) check();
    // Cheap poll so a student sitting on the page before class sees Join
    // light up, or picks up a changed link, without reloading.
    const timer = setInterval(check, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [groupId, initialLink, enabled]);

  return { link, checking };
}

/* ─── Join session button ───────────────────────────── */

function JoinSessionButton({ link, checking }: { link: string | null; checking: boolean }) {
  if (!link) {
    return (
      <div className="w-full sm:w-auto shrink-0">
        <button
          disabled
          title="Your tutor hasn't shared the class link yet. It'll appear here automatically."
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-muted text-muted-foreground font-semibold text-sm cursor-not-allowed opacity-60"
        >
          <Video className="size-4" /> {checking ? 'Checking for link…' : 'Link not ready yet'}
        </button>
      </div>
    );
  }

  return (
    <div className="w-full sm:w-auto shrink-0">
      <a
        href={link}
        target="_blank"
        rel="noopener noreferrer"
        className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-brand text-white font-semibold text-sm hover:bg-brand/90 transition"
      >
        <Video className="size-4" /> Join Now
      </a>
    </div>
  );
}

/* ─── External channel tab ──────────────────────────── */

function ExternalChannelTab({ groupId, platform, url, tutorName }: {
  groupId: string;
  platform: 'whatsapp' | 'classroom';
  url: string;
  tutorName: string;
}) {
  const KEY = `itutor.joinedChannels.${groupId}`;
  const channelKey = platform === 'whatsapp' ? 'wa' : 'gc';

  const [joined, setJoined] = useState<boolean>(() => {
    try {
      const stored = JSON.parse(typeof window !== 'undefined' ? localStorage.getItem(KEY) || '{}' : '{}');
      return !!stored[channelKey];
    } catch { return false; }
  });

  const handleJoin = () => {
    window.open(url, '_blank', 'noreferrer');
    try {
      const stored = JSON.parse(localStorage.getItem(KEY) || '{}');
      stored[channelKey] = true;
      localStorage.setItem(KEY, JSON.stringify(stored));
    } catch {}
    setJoined(true);
  };

  const isWhatsApp = platform === 'whatsapp';
  const platformName = isWhatsApp ? 'WhatsApp' : 'Google Classroom';
  const Icon = isWhatsApp ? MessageSquare : Globe;
  const color = isWhatsApp ? '#25D366' : '#1A73E8';
  const bgClass = isWhatsApp ? 'bg-[#25D366]' : 'bg-[#1A73E8]';

  return (
    <div className="max-w-md mx-auto space-y-5 py-4">
      {/* Icon + heading */}
      <div className="flex flex-col items-center text-center gap-4 py-6">
        <div className="size-16 rounded-2xl grid place-items-center text-white shadow-lg" style={{ background: color }}>
          <Icon className="size-8" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-ink">{platformName} group</h2>
          <p className="text-sm text-muted-foreground mt-1">
            {tutorName} uses {platformName} to share announcements, materials, and schedule updates with this class.
          </p>
        </div>
      </div>

      {/* Join card */}
      <div className="rounded-2xl border border-border bg-background p-5 space-y-4">
        {joined ? (
          <div className="text-center space-y-3">
            <div className="size-12 rounded-full bg-brand/10 grid place-items-center mx-auto">
              <CheckIcon className="size-6 text-brand-deep" />
            </div>
            <div>
              <div className="font-semibold text-ink">You've joined the {platformName} group</div>
              <p className="text-sm text-muted-foreground mt-0.5">You can rejoin at any time using the button below.</p>
            </div>
            <button
              onClick={handleJoin}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-white transition"
              style={{ background: color }}
            >
              <ExternalLink className="size-4" /> Open {platformName}
            </button>
          </div>
        ) : (
          <div className="text-center space-y-3">
            <div>
              <div className="font-semibold text-ink">Join the {platformName} group</div>
              <p className="text-sm text-muted-foreground mt-0.5">
                Stay up to date with reminders, materials, and class announcements.
              </p>
            </div>
            <button
              onClick={handleJoin}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl text-sm font-semibold text-white transition hover:opacity-90 w-full justify-center"
              style={{ background: color }}
            >
              <Icon className="size-4" /> Join {platformName} group
            </button>
            <p className="text-[11px] text-muted-foreground">You'll be taken to {platformName} to join. Come back here after.</p>
          </div>
        )}
      </div>
    </div>
  );
}

/* ─── Channel join banner ────────────────────────────── */

function ChannelJoinBanner({ group, tutorName }: { group: Group; tutorName: string }) {
  const wa = group.whatsapp_link?.trim();
  const gc = group.google_classroom_link?.trim();
  if (!wa && !gc) return null;

  const KEY = `itutor.joinedChannels.${group.id}`;
  const [joined, setJoined] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(typeof window !== 'undefined' ? localStorage.getItem(KEY) || '{}' : '{}'); } catch { return {}; }
  });

  const mark = (k: 'wa' | 'gc') => {
    const next = { ...joined, [k]: true };
    setJoined(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {}
  };

  const allJoined = (!wa || joined.wa) && (!gc || joined.gc);
  if (allJoined) return null;

  return (
    <div className="rounded-2xl border border-brand/30 bg-brand-soft/40 p-4">
      <div className="flex items-start gap-3">
        <div className="size-10 rounded-xl bg-brand text-white grid place-items-center shrink-0">
          <MessageCircle className="size-5" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-bold text-ink">Join your class channels</div>
          <p className="text-sm text-muted-foreground mt-0.5">
            {tutorName} uses external channels to share reminders, materials, and updates. Join below so you don't miss anything.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {wa && !joined.wa && (
              <a href={wa} target="_blank" rel="noreferrer" onClick={() => mark('wa')}
                className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-[#25D366] text-white text-sm font-semibold hover:opacity-90 transition">
                <MessageSquare className="size-4" /> Join WhatsApp group
              </a>
            )}
            {gc && !joined.gc && (
              <a href={gc} target="_blank" rel="noreferrer" onClick={() => mark('gc')}
                className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-ink text-white text-sm font-semibold hover:bg-forest transition">
                <Globe className="size-4" /> Join Google Classroom
              </a>
            )}
            {wa && joined.wa && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-deep">
                <CheckIcon className="size-3.5" /> WhatsApp joined
              </span>
            )}
            {gc && joined.gc && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-deep">
                <CheckIcon className="size-3.5" /> Classroom joined
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Stream ─────────────────────────────────────────── */

// Link posts have no dedicated link_url column — the composer writes the raw
// URL as its own line in message_body, so detect a line that IS a bare URL.
const URL_LINE_RE = /^https?:\/\/\S+$/;

function StreamTab({ groupId, group, tutorName }: { groupId: string; group: Group; tutorName: string }) {
  const [posts, setPosts] = useState<StreamPost[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/groups/${groupId}/stream`, { cache: 'no-store' })
      .then(r => r.json())
      .then(d => {
        const raw: any[] = d.posts ?? d.data ?? [];
        setPosts(raw.map((p: any) => {
          const firstAttachment = (p.attachments ?? [])[0];
          const attachmentName = firstAttachment?.file_name ?? p.attachment_name ?? null;
          const attachmentUrl = firstAttachment?.file_url ?? p.attachment_url ?? null;

          const body = p.message_body ?? p.body ?? p.content ?? '';
          const rawLines = body.split('\n').filter(Boolean);
          // A bare-URL line is shown as the clickable chip below, so keep it
          // out of the title/body text to avoid rendering the link twice.
          const urlLine = rawLines.find((l: string) => URL_LINE_RE.test(l.trim()));
          const linkUrl = p.link_url ?? p.url ?? (urlLine ? urlLine.trim() : null);
          const textLines = rawLines.filter((l: string) => !URL_LINE_RE.test(l.trim()));
          const hasExplicitTitle = !!(p.title ?? p.heading);
          const title = p.title ?? p.heading ?? textLines[0] ?? (linkUrl ? 'Shared a link' : '');
          const bodyText = (hasExplicitTitle ? textLines : textLines.slice(1)).join('\n');

          // post_type is 'content' for BOTH attachment and link posts, so
          // derive the display kind from what the post actually contains
          // instead of trusting post_type directly.
          const kind: StreamPost['kind'] = attachmentName ? 'attachment' : linkUrl ? 'link' : 'announcement';

          return {
            id: p.id,
            kind,
            title,
            body: bodyText,
            at: p.created_at
              ? new Date(p.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
              : '',
            pinned: p.pinned_at !== null && p.pinned_at !== undefined,
            attachmentName,
            attachmentUrl,
            linkUrl,
          };
        }));
      })
      .catch(() => setPosts([]))
      .finally(() => setLoading(false));
  }, [groupId]);

  const sorted = [...posts].sort((a, b) => (a.pinned ? -1 : 0) - (b.pinned ? -1 : 0));

  const meta: Record<StreamPost['kind'], { icon: React.ComponentType<{ className?: string }>; cls: string; tag: string }> = {
    announcement: { icon: Bell,      cls: 'bg-amber-100 text-amber-700',   tag: 'Announcement' },
    attachment:   { icon: Paperclip, cls: 'bg-violet-100 text-violet-700', tag: 'Attachment' },
    link:         { icon: LinkIcon,  cls: 'bg-sky-100 text-sky-700',        tag: 'Link' },
  };

  return (
    <div className="grid lg:grid-cols-[1fr,280px] gap-6">
      <div className="space-y-3">
        <ChannelJoinBanner group={group} tutorName={tutorName} />
        <div className="rounded-xl border border-dashed border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          The stream is read-only — your tutor posts here. Use Messages to reply.
        </div>

        {loading && <div className="flex justify-center py-10"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand" /></div>}

        {!loading && sorted.length === 0 && (
          <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
            <MessageCircle className="size-8 mx-auto mb-3 opacity-30" />
            <p>No posts yet. Your tutor will post announcements here.</p>
          </div>
        )}

        {sorted.map((p) => {
          const M = meta[p.kind];
          const Icon = M.icon;
          return (
            <div key={p.id}
              className={cn('rounded-2xl bg-background border p-4 flex gap-3',
                p.pinned ? 'border-coral/40 ring-1 ring-coral/20' : 'border-border')}>
              <div className={cn('size-10 rounded-xl grid place-items-center shrink-0', M.cls)}>
                <Icon className="size-4" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{M.tag}</span>
                  {p.pinned && (
                    <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-coral-soft text-coral inline-flex items-center gap-1">
                      <Pin className="size-3" /> Pinned
                    </span>
                  )}
                </div>
                <div className="mt-1 font-semibold text-ink">{p.title}</div>
                {p.body && <p className="text-sm text-muted-foreground mt-1">{p.body}</p>}
                {p.attachmentName && p.attachmentUrl && (
                  <a
                    href={p.attachmentUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-border bg-muted/40 text-xs font-semibold text-ink hover:bg-muted">
                    <Download className="size-3.5" /> {p.attachmentName}
                  </a>
                )}
                {p.linkUrl && (
                  <a href={p.linkUrl} target="_blank" rel="noreferrer"
                    className="mt-3 inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-border bg-muted/40 text-xs font-semibold text-brand-deep hover:bg-brand-soft">
                    <ExternalLink className="size-3.5" /> {p.linkUrl}
                  </a>
                )}
                <div className="mt-2 text-[11px] text-muted-foreground">{p.at}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Sidebar */}
      <aside className="space-y-4">
        <div className="rounded-2xl bg-background border border-border p-4">
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Class info</div>
          <div className="mt-3 space-y-2 text-sm">
            <InfoRow label="Tutor"   value={tutorName} />
            <InfoRow label="Subject" value={group.subject || '—'} />
            <InfoRow label="Format"  value="Group · weekly" />
          </div>
        </div>
        <div className="rounded-2xl bg-background border border-border p-4">
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Pinned</div>
          <ul className="mt-3 space-y-2 text-sm">
            {sorted.filter(p => p.pinned).map(p => (
              <li key={p.id} className="flex items-start gap-2">
                <Pin className="size-3.5 text-coral mt-0.5 shrink-0" />
                <span className="text-ink line-clamp-2">{p.title}</span>
              </li>
            ))}
            {sorted.filter(p => p.pinned).length === 0 && (
              <li className="text-xs text-muted-foreground">Nothing pinned yet.</li>
            )}
          </ul>
        </div>
        {(group.whatsapp_link || group.google_classroom_link) && (
          <div className="rounded-2xl bg-background border border-border p-4">
            <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Class channels</div>
            <div className="mt-3 space-y-2">
              {/* The real WhatsApp URL never reaches this page — this button asks
                  the server for a single-use redirect token, same as the toolbar
                  version, so it self-hides for anyone who isn't an approved member. */}
              {group.whatsapp_link && <WhatsAppJoinButton groupId={groupId} variant="toolbar" />}
              {group.google_classroom_link && (
                <a
                  href={group.google_classroom_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 px-3 py-1.5 rounded-[10px] text-[12px] font-semibold no-underline border border-border bg-muted/40 text-ink hover:bg-muted transition"
                >
                  <Globe className="size-4 text-[#1A73E8] shrink-0" /> Google Classroom
                </a>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[11px] uppercase tracking-wider font-bold text-muted-foreground">{label}</span>
      <span className="text-ink font-medium text-right truncate">{value}</span>
    </div>
  );
}

/* ─── Sessions ───────────────────────────────────────── */

function SessionsTab({ groupId, userId, group, meetingLink }: {
  groupId: string;
  userId: string;
  group: Group;
  /** The page's polled class link (useClassLink). GET /sessions also sends a
   *  meeting_link, but it is read once when the tab opens, so rows built from
   *  it kept a URL the tutor had since replaced while the header moved on. */
  meetingLink: string | null;
}) {
  // What this student actually holds. A room seat gets directions; an online
  // seat gets a link. On a hybrid class both exist and only one is theirs,
  // so guessing from the class format alone would send half the roster to
  // the wrong place.
  const inPerson =
    group.my_seat_type === 'physical' ||
    (group.my_seat_type === null && group.class_format === 'physical');
  const venue = group.venue;
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch(`/api/groups/${groupId}/sessions`, { cache: 'no-store' });
        const d = await res.json();

        const rawSessions: any[] = d.sessions ?? d.data ?? [];

        const allOccs: any[] = rawSessions.flatMap((s: any) =>
          (s.occurrences ?? []).map((o: any) => ({
            id: o.id,
            sessionId: s.id,
            topic: o.title ?? occurrenceTitle(s.title, o.scheduled_start_at),
            date: o.scheduled_start_at,
            durationMin: s.duration_minutes ?? 60,
          }))
        );

        const now = new Date();
        const upcoming = allOccs.filter(o => new Date(o.date) > now)
          .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
        const past = allOccs.filter(o => new Date(o.date) <= now)
          .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        const sorted = [...upcoming, ...past];

        if (!sorted.length) { setSessions([]); return; }

        const occIds = sorted.map(o => o.id);
        const attMap: Record<string, 'attended' | 'late' | 'missed'> = {};
        try {
          // `session_attendance` does not exist and never did — this read
          // threw on every load and the catch swallowed it, so every past
          // session showed as unmarked no matter what the tutor recorded.
          // The register writes `session_attendance_log`, keyed on
          // student_id, and RLS lets a student read their own rows.
          const { data: att } = await supabase
            .from('session_attendance_log')
            .select('occurrence_id, status')
            .eq('student_id', userId)
            .in('occurrence_id', occIds);
          (att ?? []).forEach((a: any) => {
            if (a.status === 'attended') attMap[a.occurrence_id] = 'attended';
            else if (a.status === 'late') attMap[a.occurrence_id] = 'late';
            else if (a.status === 'absent') attMap[a.occurrence_id] = 'missed';
          });
        } catch (attErr) {
          console.error('[SessionsTab] attendance read failed:', attErr);
        }

        setSessions(sorted.map(o => ({
          ...o,
          attendance: new Date(o.date) > now ? 'pending' : (attMap[o.id] ?? 'pending'),
        })));
      } catch (err) {
        console.error('[SessionsTab]', err);
        setSessions([]);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [groupId, userId]);

  if (loading) return <div className="flex justify-center py-10"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand" /></div>;

  if (!sessions.length) {
    return (
      <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
        <CalendarIcon className="size-8 mx-auto mb-3 opacity-30" />
        <p>No sessions scheduled yet.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* The banner has to match the seat. Telling someone who is walking to
          a classroom that "the same link is reused for every session" is not
          merely unhelpful — it is the wrong instruction. */}
      {inPerson ? (
        <div className="rounded-xl border border-dashed border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground flex items-start gap-2">
          <MapPin className="size-3.5 mt-0.5 shrink-0 text-brand-deep" />
          <span>
            {venue
              ? <>You attend this class in person at <span className="font-semibold text-ink">{venue.name}</span>{venue.region ? `, ${venue.region.name}` : ''}.</>
              : <>You attend this class in person.</>}
          </span>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground flex items-start gap-2">
          <Video className="size-3.5 mt-0.5 shrink-0 text-brand-deep" />
          <span>Your tutor's class link — the same link is used for every session. Tap Join when it's time.</span>
        </div>
      )}

      {/* Directions, once. Repeating them on twenty session rows is how the
          one row that DID move stops standing out. */}
      {inPerson && venue && (
        <div className="rounded-2xl border border-border bg-background p-4">
          <div className="flex items-start gap-3">
            <div className="size-9 rounded-xl bg-brand-soft grid place-items-center shrink-0">
              <MapPin className="size-4 text-brand-deep" />
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-ink text-sm">{venue.name}</div>
              {venue.region && <div className="text-xs text-muted-foreground">{venue.region.name}</div>}
              {venue.address_line && <div className="text-sm text-ink mt-1.5">{venue.address_line}</div>}
              {venue.access_instructions && <div className="text-xs text-muted-foreground mt-1">{venue.access_instructions}</div>}
              {venue.arrival_notes && <div className="text-xs text-muted-foreground mt-1">{venue.arrival_notes}</div>}
              {/* The address is withheld until enrolment by default. Saying so
                  beats an empty space that reads as 'the tutor forgot'. */}
              {venue.address_hidden && (
                <div className="text-xs text-muted-foreground mt-1.5 italic">The exact address is shared once you have joined.</div>
              )}
              {venue.address_line && (
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${venue.name}, ${venue.address_line}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-deep hover:underline mt-2"
                >
                  Open in Maps <ExternalLink className="size-3" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {sessions.map((s, i) => {
        const d = new Date(s.date);
        const future = d > new Date();
        const att = s.attendance;
        return (
          <div key={s.id ?? i}
            className="rounded-2xl bg-background border border-border p-4 flex flex-col md:flex-row md:items-center gap-4">
            <div className="flex items-center gap-3 md:w-72">
              <div className="text-center bg-brand-soft text-brand-deep rounded-lg px-3 py-1.5 leading-tight shrink-0">
                <div className="text-base font-bold tabular-nums">{d.getDate()}</div>
                <div className="text-[9px] uppercase font-bold tracking-wider">
                  {d.toLocaleString(undefined, { month: 'short' })}
                </div>
              </div>
              <div className="min-w-0">
                <div className="font-semibold text-ink text-sm truncate">{s.topic}</div>
                <div className="text-xs text-muted-foreground inline-flex items-center gap-1">
                  <Clock className="size-3" />
                  {d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
                  {' · '}
                  {d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                  {' · '}
                  {s.durationMin}m
                </div>
              </div>
            </div>

            <div className="flex flex-1 items-center gap-2 flex-wrap">
              {future ? (
                <Pill tone="amber"   icon={Clock} label="Upcoming" />
              ) : att === 'attended' ? (
                <Pill tone="emerald" icon={Check} label="Attended" />
              ) : att === 'late' ? (
                <Pill tone="amber"   icon={Clock} label="Late" />
              ) : att === 'missed' ? (
                <Pill tone="rose"    icon={X}     label="Missed" />
              ) : null}
            </div>

            <div className="flex items-center gap-1.5">
              {inPerson ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
                  <MapPin className="size-3.5" /> {venue?.name ?? 'In person'}
                </span>
              ) : (<>
              {meetingLink && (
                <a
                  href={meetingLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-brand text-white text-xs font-semibold hover:bg-brand/90">
                  <Video className="size-3.5" /> Join
                </a>
              )}
              {!meetingLink && (
                <span className="text-[11px] text-muted-foreground italic">Link not shared yet</span>
              )}
              </>)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ─── Members ────────────────────────────────────────── */

function MembersTab({ groupId, userId }: { groupId: string; userId: string }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/groups/${groupId}/members`, { cache: 'no-store' })
      .then(r => r.json())
      .then(d => {
        const raw: any[] = d.members ?? d.data ?? [];
        setMembers(raw.map((m: any) => {
          const profile = Array.isArray(m.profile) ? m.profile[0] : m.profile;
          const name = profile?.full_name || 'Student';
          return {
            id: m.id,
            name,
            initials: initials(name),
            joined: m.joined_at ? fmtJoined(m.joined_at) : '—',
            self: m.user_id === userId,
          };
        }));
      })
      .catch(() => setMembers([]))
      .finally(() => setLoading(false));
  }, [groupId, userId]);

  if (loading) return <div className="flex justify-center py-10"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand" /></div>;

  if (!members.length) {
    return (
      <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
        <Users className="size-8 mx-auto mb-3 opacity-30" /><p>No other members yet.</p>
      </div>
    );
  }

  const sorted = [...members].sort((a, b) => (a.self ? -1 : b.self ? 1 : 0));

  return (
    <div className="space-y-3">
      <div className="text-xs text-muted-foreground">{members.length} students in this class.</div>
      <div className="grid sm:grid-cols-2 gap-3">
        {sorted.map((m) => (
          <div key={m.id}
            className={cn('rounded-2xl border bg-background p-4 flex items-center gap-3',
              m.self ? 'border-brand bg-brand-soft/30' : 'border-border')}>
            <div className="size-10 rounded-full bg-gradient-to-br from-brand to-emerald-400 grid place-items-center text-white font-bold text-xs shrink-0">
              {m.initials}
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-ink text-sm truncate">
                {m.name}
                {m.self && <span className="ml-1.5 text-[10px] font-bold uppercase tracking-wider text-brand-deep">(you)</span>}
              </div>
              <div className="text-xs text-muted-foreground">Joined {m.joined}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ─── Leave class button ─────────────────────────────── */

function LeaveClassButton({ groupId }: { groupId: string }) {
  const router = useRouter();
  const { profile } = useProfile();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState<'cancel' | 'leave' | null>(null);
  const [err, setErr] = useState('');
  const [periodEnd, setPeriodEnd] = useState<string | null>(null);
  const [hasSubscription, setHasSubscription] = useState(false);

  // Fetch enrollment info when modal opens
  useEffect(() => {
    if (!open || !profile?.id) return;
    supabase
      .from('group_enrollments')
      .select('id, current_period_end, cancel_at_period_end')
      .eq('group_id', groupId)
      .eq('student_id', profile.id)
      .eq('enrollment_type', 'SUBSCRIPTION')
      .in('status', ['ACTIVE', 'GRACE'])
      .maybeSingle()
      .then(({ data }) => {
        setHasSubscription(!!data);
        setPeriodEnd(data?.current_period_end ?? null);
      });
  }, [open, profile?.id, groupId]);

  const act = useCallback(async (immediate: boolean) => {
    if (!profile) return;
    setLoading(immediate ? 'leave' : 'cancel');
    setErr('');
    try {
      const res = await fetch(`/api/groups/${groupId}/members/${profile.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ immediate }),
      });
      if (!res.ok) throw new Error((await res.json())?.error ?? 'Something went wrong');
      router.push('/student/classes');
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong');
      setLoading(null);
    }
  }, [groupId, profile, router]);

  const close = () => { if (loading) return; setOpen(false); setErr(''); };

  const accessDate = periodEnd
    ? new Date(periodEnd).toLocaleDateString('en-TT', { day: 'numeric', month: 'long', year: 'numeric' })
    : null;

  return (
    <>
      <button onClick={() => setOpen(true)}
        className="text-xs font-semibold text-muted-foreground hover:text-rose-600 transition">
        Leave class
      </button>

      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 backdrop-blur-sm p-4" onClick={close}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-2xl bg-background border border-border shadow-xl p-6 space-y-4">
            <div>
              <div className="font-bold text-ink text-lg">Manage subscription</div>
              <p className="text-sm text-muted-foreground mt-1">Choose how you'd like to leave this class.</p>
            </div>

            {hasSubscription ? (
              <div className="space-y-3">
                {/* Option 1 — Cancel subscription, keep access */}
                <div className="rounded-xl border border-border p-4 space-y-2">
                  <div className="font-semibold text-ink text-sm">Cancel subscription</div>
                  <p className="text-xs text-muted-foreground">
                    Stops future payments and reminders. You keep full access until
                    {accessDate ? <strong className="text-ink"> {accessDate}</strong> : ' the end of your paid period'}.
                  </p>
                  <button
                    onClick={() => act(false)}
                    disabled={!!loading}
                    className="mt-1 w-full px-4 py-2 rounded-xl border border-rose-300 bg-rose-50 text-rose-700 text-sm font-semibold hover:bg-rose-100 disabled:opacity-50"
                  >
                    {loading === 'cancel' ? 'Cancelling…' : 'Cancel subscription'}
                  </button>
                </div>

                {/* Option 2 — Cancel and leave immediately */}
                <div className="rounded-xl border border-border p-4 space-y-2">
                  <div className="font-semibold text-ink text-sm">Cancel subscription & leave class</div>
                  <p className="text-xs text-muted-foreground">
                    Cancels your subscription and removes your access immediately. You will lose access to the stream and sessions right away.
                  </p>
                  <button
                    onClick={() => act(true)}
                    disabled={!!loading}
                    className="mt-1 w-full px-4 py-2 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 disabled:opacity-50"
                  >
                    {loading === 'leave' ? 'Leaving…' : 'Cancel subscription & leave class'}
                  </button>
                </div>
              </div>
            ) : (
              /* No subscription — single leave option */
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">You'll lose access to the stream and sessions immediately.</p>
                <button
                  onClick={() => act(true)}
                  disabled={!!loading}
                  className="w-full px-4 py-2 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 disabled:opacity-50"
                >
                  {loading === 'leave' ? 'Leaving…' : 'Leave class'}
                </button>
              </div>
            )}

            {err && <p className="text-xs text-rose-600">{err}</p>}

            <button onClick={close} disabled={!!loading} className="w-full px-4 py-2 rounded-xl border border-border text-sm font-semibold hover:bg-muted disabled:opacity-50">
              Keep my subscription
            </button>
          </div>
        </div>
      )}
    </>
  );
}
