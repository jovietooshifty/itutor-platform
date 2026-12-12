'use client';

// The class detail VIEW — everything /student/explore/[groupId] renders, lifted
// out of that route so the parent's class page can render the same thing.
//
// It moved because Next forbids a page.tsx from exporting anything but the route
// contract, and because a parent-only copy of this screen would be a second
// description of one class. The parent sees the class the student sees.
//
// The route files are now thin: each supplies its own shell, its own loading of
// GroupData via fetchClassDetail, and its own CTA behaviour through onJoin.


import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { usePhysicalClasses } from '@/lib/hooks/usePhysicalClasses';
import {
  ArrowLeft, Star, Calendar, Clock, Users, Check, Lock,
  CreditCard, X, Loader2, Sparkles, BadgeCheck,
  MessageSquare, Globe, Flame, BookOpen, ShieldCheck, ChevronRight, CheckCircle2,
  HeartHandshake, Lightbulb, MapPin,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { StarRow } from '@/components/ratings/StarInput';
import { useProfile } from '@/lib/hooks/useProfile';
import { supabase } from '@/lib/supabase/client';
import { fmtTTD } from '@/lib/utils/formatCurrency';
import { formatLevel } from '@/lib/utils/formatLevel';
import {
  parseScheduleData,
  scheduleToDisplay,
  sessionPatternsToDisplay,
  sessionPatternWeekdays,
  withRemainingSessions,
  occurrenceTitle,
  astWeekday,
  astDayOfMonth,
  formatAstDate,
  formatAstTimeRange,
  AST_LABEL,
} from '@/lib/utils/scheduleFormat';
import { preorderEligibility, computeReleaseDate, isShortClass } from '@/lib/payments/secureSpot';
import { classCapacityDisplay } from '@/lib/utils/classCapacity';
import TutorCredentials from '@/components/TutorCredentials';
import CheckoutCreditsChoice, { type CreditChoice } from '@/components/credits/CheckoutCreditsChoice';
import BalanceChip from '@/components/credits/BalanceChip';
import { invalidateCredits, useCredits } from '@/lib/credits/useCredits';

// 'cash-held' is its own outcome rather than 'joined': the seat is held but
// nothing is paid, and telling someone they have joined when the tutor can
// still release the place would be a claim they act on.
export type Step =
  | 'detail'
  | 'join'
  | 'joined'
  | 'awaiting-approval'
  | 'awaiting-parent'
  | 'cash-held';

/**
 * Whether this viewer needs a parent's permission to enrol, resolved server-side
 * by /api/student/class-requests.
 *
 * It cannot be worked out on the client: the setting lives on parent_child_links
 * (migration 224), not on the profile, and a spend ceiling can force approval on
 * even when the self-pay toggle is off. The client asks and renders the answer —
 * and the join routes re-check it, so a wrong answer here is a cosmetic bug
 * rather than a way to reach a card form.
 */
export type ParentGate = {
  needsParentApproval: boolean;
  parentName: string | null;
  pending: { id: string; requestedAt: string } | null;
};

type Occurrence = {
  id: string;
  scheduled_start_at: string;
  scheduled_end_at: string;
  status: string | null;
  cancelled_at: string | null;
};

export type SessionRow = {
  id: string;
  title: string | null;
  duration_minutes: number | null;
  // The tutor's recurrence — the source of truth for "when does this class meet"
  recurrence_type: string | null;
  recurrence_days: number[] | null;
  start_time: string | null;
  starts_on: string | null;
  ends_on: string | null;
  occurrences: Occurrence[];
};

export type GroupData = {
  id: string;
  name: string;
  description: string | null;
  subject: string | null;
  topic: string | null;
  form_level: string | null;
  tutor_id: string;
  price_monthly: number | null;
  price_per_session: number | null;
  // Carried so callers ask isPaidGroup() the same question the server asks.
  pricing_model?: string | null;
  /** A crash course's one-time fee (pricing_model 'ONE_TIME', migration 285). */
  price_per_course?: number | null;
  max_students: number;
  require_join_requests: boolean;
  feedback_mode: string | null;
  cover_image: string | null;
  schedule_display: string | null;
  schedule_data: string | null;
  session_length_minutes: number | null;
  session_frequency: string | null;
  /** Null unless the viewer is enrolled (or the tutor); see has_* for everyone. */
  whatsapp_link: string | null;
  google_classroom_link: string | null;
  /** Whether the class has a WhatsApp group / Google Classroom — public. */
  has_whatsapp_group: boolean;
  has_google_classroom: boolean;
  average_rating: number | null;
  tutor: { id: string; full_name: string | null; display_name: string | null; avatar_url: string | null; verified: boolean } | null;
  member_count: number;
  enrolled: boolean;
  memberStatus: string | null;
  paymentPending: boolean;
  /** When a card hold lapses. Null for a cash hold, which never lapses. */
  paymentPendingExpiresAt?: string | null;
  parent_feedback_price: number | null;
  active_promotion: { id: string; kind: string; discount: number; student_cap: number | null; duration_days: number | null } | null;
  sessions: SessionRow[];
  secure_spot_enabled: boolean;
  end_date: string | null;
  /** Set when THIS student holds a secured spot in the class. */
  secured: { releaseDate: string | null } | null;
  /** Set when this student's secured spot ran its month out and ended. */
  lapsed_secure_spot: { releaseDate: string | null } | null;
  // ── In person (migration 242) ──
  // All optional: absent on any environment without 242, and on every class
  // created before it. Absent means online, which is what those classes are.
  class_format?: 'online' | 'physical' | 'hybrid' | null;
  /**
   * The venue, already filtered by the API for this viewer. `address_line` and
   * the notes are null unless the class is public-address, the viewer is
   * enrolled or secured, or they are the tutor — so this component never has to
   * decide who may see a street address, and cannot get it wrong.
   */
  venue?: {
    id: string;
    name: string;
    region: { id: string; name: string } | null;
    address_line: string | null;
    access_instructions: string | null;
    arrival_notes: string | null;
    /** True when there IS an address and this viewer is not allowed it yet. */
    address_hidden: boolean;
  } | null;
  /** The tutor takes cash at the venue. Never true for an online-only class. */
  accepts_cash?: boolean | null;
  /** Tutor break (Pause class), from GET /api/groups/[groupId]. Null = none. */
  class_break?: { state: 'none' | 'scheduled' | 'active'; from: string | null; until: string | null; closedToNewStudents: boolean } | null;
  /** Per seat type, from the server. Null when 242 is not applied. */
  seat_availability?: Array<{
    seat: 'online' | 'physical';
    unavailable: boolean;
    capacity: number | null;
    enrolled: number;
    remaining: number | null;
    full: boolean;
    priceTtd: number | null;
  }> | null;
};

/**
 * Can this class be reserved rather than joined, and on what dates?
 *
 * Same helper the server uses, so the button a student sees and the route that
 * charges them can't disagree about whether the class has started.
 */
/** Exported: the parent's class page must buy the same product the student
 *  does, and "is this a preorder" is the fork. */
/**
 * Does this viewer still have to ASK before they can join? True on a class
 * that takes requests, until the tutor has approved (or invited) them. Once
 * approved, the same button pays rather than asks — on a paid class approval is
 * permission to pay, and the API no longer reports it as enrolled.
 */
export function needsTutorRequest(group: GroupData): boolean {
  return group.require_join_requests && !['approved', 'invited', 'active'].includes(group.memberStatus ?? '');
}

/** A crash course: one price for the whole course, paid once. */
export function isCrashCourse(group: Pick<GroupData, 'pricing_model' | 'price_per_course'>): boolean {
  return group.pricing_model === 'ONE_TIME' && Number(group.price_per_course ?? 0) > 0;
}

/** What one place costs: the course fee for a crash course, else the monthly / session price. */
export function groupPrice(group: GroupData): number {
  if (isCrashCourse(group)) return Number(group.price_per_course);
  return group.price_monthly ?? group.price_per_session ?? 0;
}

export function preorderFor(group: GroupData) {
  // A crash course is paid once on joining; it never takes reservations.
  if (!group.secure_spot_enabled || isCrashCourse(group)) return null;
  const eligibility = preorderEligibility(group.sessions);
  if (!eligibility.eligible) return null;
  const { firstSession } = eligibility;
  return {
    firstSession,
    releaseDate: computeReleaseDate({ firstSession, endDate: group.end_date }),
    shortClass: isShortClass({ firstSession, endDate: group.end_date }),
  };
}

type ReviewItem = {
  id: string; rating: number; comment: string | null; reviewer_name: string;
  patience: number | null; explanation: number | null; classMaterial: number | null;
};

type AgendaItem = { id: string; title: string; start: Date; end: Date; durationMin: number; status: 'live' | 'soon' | 'scheduled' };

const GRADIENTS = [
  'from-brand to-emerald-400', 'from-sky-500 to-cyan-400',
  'from-orange-500 to-amber-400', 'from-fuchsia-500 to-purple-500',
  'from-rose-500 to-pink-400', 'from-indigo-500 to-blue-500',
];

function promoLabel(promo: { kind: string; discount: number; student_cap: number | null; duration_days: number | null; created_at?: string; used_count?: number }): string {
  if (promo.kind === 'early-bird' && promo.student_cap) {
    const remaining = promo.student_cap - (promo.used_count ?? 0);
    return `Next ${remaining} student${remaining !== 1 ? 's' : ''} get ${promo.discount}% off`;
  }
  if (promo.kind === 'time-limited' && promo.duration_days && promo.created_at) {
    const exp = new Date(promo.created_at);
    exp.setDate(exp.getDate() + promo.duration_days);
    const daysLeft = Math.max(0, Math.ceil((exp.getTime() - Date.now()) / 86400000));
    return `${promo.discount}% off · ${daysLeft} day${daysLeft !== 1 ? 's' : ''} left`;
  }
  return `${promo.discount}% off`;
}

function gradientForGroup(name: string): string {
  return GRADIENTS[Math.abs([...name].reduce((a, c) => a + c.charCodeAt(0), 0)) % GRADIENTS.length];
}

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Full week with the class's recurring days highlighted.
function WeekdayChips({ days }: { days: Set<number> }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {WEEKDAY_LABELS.map((label, i) => {
        const on = days.has(i);
        return (
          <span
            key={label}
            aria-label={`${label}${on ? ' (class day)' : ''}`}
            className={cn(
              'inline-flex h-7 min-w-[2.5rem] items-center justify-center rounded-full px-2 text-[11px] font-semibold',
              on ? 'bg-brand text-[#0d2318]' : 'bg-muted text-muted-foreground/50'
            )}
          >
            {label}
          </span>
        );
      })}
    </div>
  );
}

/* ─── Modal shell ────────────────────────────────────── */

export function Modal({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        className="relative w-full max-h-[92vh] overflow-y-auto rounded-t-3xl border border-border bg-background p-5 shadow-2xl sm:max-w-md sm:rounded-3xl"
      >
        {children}
      </div>
    </div>
  );
}

/* ─── Detail screen ──────────────────────────────────── */

// Exported so the PARENT class page renders THIS view rather than a thinner
// parent-only copy of it. Presentation is shared; only the CTA differs, which is
// exactly what onJoin is for.
export function Detail({
  group,
  onJoin,
  variant = 'student',
  parentGate = null,
  approvedChildName = null,
}: {
  group: GroupData;
  onJoin: () => void;
  /** Whose app this is rendering in. Only the destinations differ — a parent
   *  following a /student/* link is bounced straight back out by AuthProvider. */
  variant?: 'student' | 'parent';
  /** Null while it is still being fetched, and for the parent's own view — a
   *  parent is never gated by themselves. */
  parentGate?: ParentGate | null;
  /** Parent view only: a child the tutor approved who is not paid for yet.
   *  This page's memberStatus is the PARENT's (always null), so without it the
   *  button kept saying "Request to join" for a child already accepted. */
  approvedChildName?: string | null;
}) {
  const isParent = variant === 'parent';
  const browseHref = isParent ? '/parent/classes' : '/student/find-tutors';
  // group.enrolled describes the VIEWER. On the parent page that is the parent
  // themselves — a parent enrolled in their own right (joined via a share link)
  // opens the class like anyone else. The class page has no role gate.
  const openClassHref = `/student/classes/${group.id}`;
  const tutorHref = group.tutor
    ? isParent
      ? `/parent/tutors/${group.tutor.id}`
      : `/student/tutors/${group.tutor.id}`
    : '#';
  const router = useRouter();
  const isPending = group.memberStatus === 'pending';
  const spotsLeft = Math.max(0, group.max_students - group.member_count);
  // ── Fullness, per seat type where the class has them ──────────────────────
  //
  // `group.max_students` is kept by a trigger as the SUM of the two seat caps,
  // so the class-level subtraction above is arithmetically right and still
  // answers the wrong question on a hybrid class: a full room with online space
  // left is not a full class, and a class whose total has room may have no seat
  // of the kind this student wants.
  //
  // `seats_full` comes from the server, which computed it with
  // lib/utils/seatCapacity — the one place the rule lives. When it is null (242
  // unapplied, or an older API) the class-level answer is used, which is correct
  // for an online-only class and that is every class on production today.
  const seatRows = group.seat_availability ?? null;
  const offeredSeats = (seatRows ?? []).filter(s => !s.unavailable);
  const isFull =
    offeredSeats.length > 0 ? offeredSeats.every(s => s.full) : spotsLeft <= 0;
  const isLow = spotsLeft > 0 && spotsLeft <= 3;
  // What a student is told about capacity. isFull still drives the CTA and
  // the waitlist — those are behaviour, not display, and must keep reading
  // the real numbers.
  const capacity = classCapacityDisplay(group.member_count, group.max_students);
  const course = isCrashCourse(group);
  const price = groupPrice(group);
  // Promotions discount monthly subscriptions only.
  const promo = course ? null : group.active_promotion;
  const discountedPrice = promo ? Math.round(price * (1 - promo.discount / 100)) : null;
  const perLabel = course ? 'total · pay once' : group.price_monthly ? 'mo' : 'session';
  const seatsPct = Math.min(100, Math.round((group.member_count / Math.max(1, group.max_students)) * 100));

  const tutorName = group.tutor?.display_name || group.tutor?.full_name || 'Tutor';
  const tutorInitials = tutorName.replace(/^(Mr\.|Ms\.|Mrs\.|Dr\.)\s*/i, '').split(' ').map((p) => p[0]).join('').slice(0, 2);

  // Recurring schedule pattern. group_sessions — the Sessions tab, which is
  // what actually generates join links, reminders and attendance — is the
  // only version of "when this class meets" that can't drift from reality, so
  // it goes first, and only series with a session still ahead are described.
  // The hand-written `schedule_data` field has no editor left (removed from
  // Settings) and is read only for a class with no session series at all — a
  // class whose series have all run out has no schedule to advertise.
  const liveSessions = useMemo(() => withRemainingSessions(group.sessions), [group.sessions]);
  const scheduleText = useMemo(() => {
    const fromSessions = sessionPatternsToDisplay(liveSessions);
    if (fromSessions) return fromSessions;
    if ((group.sessions ?? []).length > 0) return null;
    const entries = parseScheduleData(group.schedule_data);
    if (entries.length) return scheduleToDisplay(entries);
    return group.schedule_display ?? null;
  }, [group.schedule_data, group.schedule_display, group.sessions, liveSessions]);

  // Real dated agenda from group_sessions occurrences
  const agenda = useMemo(() => buildAgenda(group.sessions), [group.sessions]);
  const nextSession = agenda[0] ?? null;

  // Recurring class days: the weekdays on the tutor's session recurrence, which
  // is what the tutor sees on their own class page. Falls back to the distinct
  // weekdays of upcoming dated occurrences, then to a hand-written schedule_data.
  const recurringDays = useMemo(() => {
    const days = new Set<number>(sessionPatternWeekdays(liveSessions));
    // AST weekday, not the viewer's — otherwise an evening class reads as the
    // next day for a student east of Trinidad.
    if (days.size === 0) for (const a of agenda) days.add(astWeekday(a.start));
    if (days.size === 0 && (group.sessions ?? []).length === 0) {
      for (const e of parseScheduleData(group.schedule_data)) {
        if (typeof e.day === 'number' && e.day >= 0 && e.day <= 6) days.add(e.day);
      }
    }
    return days;
  }, [agenda, group.schedule_data, group.sessions, liveSessions]);

  // Compact "at a glance" from real fields only
  const sessionSummary = useMemo(() => {
    const parts: string[] = [];
    if (group.session_frequency) parts.push(capitalize(String(group.session_frequency)));
    if (group.session_length_minutes) parts.push(`${group.session_length_minutes} min`);
    if (parts.length) return parts.join(' · ');
    return scheduleText ? scheduleText.split('\n')[0] : null;
  }, [group.session_frequency, group.session_length_minutes, scheduleText]);

  const stats: { label: string; value: string }[] = [];
  if (group.form_level) stats.push({ label: 'Level', value: formatLevel(group.form_level) });
  // The "Seats 0/25" tile is dropped entirely rather than reworded — a stat
  // box is the wrong place for scarcity, and the header badge already carries
  // it once there is something to say.
  if (capacity.kind !== 'hidden') stats.push({ label: 'Availability', value: capacity.label });
  stats.push({ label: 'Billing', value: price > 0 ? (course ? 'Pay once' : group.price_monthly ? 'Monthly' : 'Per session') : 'Free' });
  if (group.session_length_minutes) stats.push({ label: 'Session', value: `${group.session_length_minutes} min` });
  else stats.push({ label: 'Joining', value: group.require_join_requests ? 'On approval' : 'Instant' });

  const tags = [group.subject, group.form_level ? formatLevel(group.form_level) : null, group.topic]
    .filter((t): t is string => !!t);

  // Reviews (real, deduped API used by the class rating)
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [reviewTotal, setReviewTotal] = useState(0);
  const [showAllReviews, setShowAllReviews] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/groups/${group.id}/reviews?limit=50&sortBy=recent`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (cancelled || !json) return;
        const payload = json.data ?? json;
        const items: ReviewItem[] = (payload.items ?? []).map((it: any) => ({
          id: it.id,
          rating: Number(it.rating) || 0,
          comment: it.comment ?? null,
          reviewer_name: it.reviewer?.full_name ?? 'Student',
          patience: it.patience_rating ?? null,
          explanation: it.explanation_rating ?? null,
          classMaterial: it.class_material_rating ?? null,
        }));
        setReviews(items);
        setReviewTotal(payload.pagination?.total ?? items.length);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [group.id]);

  const computedAvg = reviews.length ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length : 0;
  const ratingAvg = group.average_rating && group.average_rating > 0 ? group.average_rating : computedAvg;
  const hasRatings = reviewTotal > 0 && ratingAvg > 0;
  const shownReviews = showAllReviews ? reviews : reviews.slice(0, 4);

  // 3-category breakdown (only reviews carrying all three sub-scores).
  const categoryReviews = reviews.filter((r) => r.patience != null && r.explanation != null && r.classMaterial != null);
  const catAvg = (key: 'patience' | 'explanation' | 'classMaterial') =>
    categoryReviews.length ? categoryReviews.reduce((s, r) => s + (r[key] ?? 0), 0) / categoryReviews.length : 0;
  const categoryCards = [
    { label: 'Patience', icon: HeartHandshake, value: catAvg('patience') },
    { label: 'Explanation', icon: Lightbulb, value: catAvg('explanation') },
    { label: 'Class material', icon: BookOpen, value: catAvg('classMaterial') },
  ];

  const preorder = useMemo(() => preorderFor(group), [group]);
  const [showExplainer, setShowExplainer] = useState(false);

  // The parent's gate outranks everything below it except facts about this
  // student that are already settled — being enrolled, already in the tutor's
  // queue, or mid-payment. It sits ABOVE the price-shaped labels because those
  // are the ones it replaces: a dependent child is never shown a price as
  // something to act on.
  //
  // A full class is the exception. The waitlist enrols nobody and charges
  // nothing, so there is nothing for a parent to approve yet.
  // ── Is the payment hold still live? ──────────────────────────────────────
  // The server decides this when the page loads, but a seat reservation is a
  // 30-minute countdown and this page can sit open for longer than it. Ticking
  // locally means the moment the hold lapses the CTA stops claiming a seat,
  // without waiting for a refetch — the whole point of the fix being that the
  // page must never say "your seat is held" when it is not.
  //
  // A null expiry is a CASH hold. Those have no timer on purpose, so they are
  // never counted down and never expire here.
  // Starts null and is filled on mount, deliberately: reading the clock during
  // render would run on the server too, and a count rendered at server time and
  // again at client time can differ by a minute — a hydration mismatch. Until
  // it is known, the server's own answer stands.
  const holdExpiresAt = group.paymentPendingExpiresAt ?? null;
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!group.paymentPending || !holdExpiresAt) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, [group.paymentPending, holdExpiresAt]);

  const holdMsLeft =
    holdExpiresAt && now !== null ? new Date(holdExpiresAt).getTime() - now : null;
  const paymentPending = group.paymentPending && (holdMsLeft === null || holdMsLeft > 0);
  // Rounded up, so a hold with 30 seconds left reads "1 minute" rather than
  // "0 minutes", which would look like it had already gone.
  const holdMinutesLeft = holdMsLeft !== null && holdMsLeft > 0 ? Math.ceil(holdMsLeft / 60_000) : null;

  const gated = Boolean(parentGate?.needsParentApproval);
  const awaitingParent = gated && Boolean(parentGate?.pending);
  const parentLabel = parentGate?.parentName ?? 'your parent';

  const ctaLabel = group.enrolled ? 'Open class'
    : approvedChildName ? 'Pay now to join'
    : isPending ? 'Request pending'
    : paymentPending ? 'Complete payment'
    : isFull ? 'Join waitlist'
    : awaitingParent ? 'Waiting on your parent'
    : gated ? 'Ask parent to enrol'
    : preorder ? 'Secure your spot'
    : needsTutorRequest(group) ? 'Request to join'
    : group.require_join_requests && price > 0 ? 'Pay now to join'
    : 'Join class';
  const ctaCaption = group.enrolled ? "You're enrolled"
    : approvedChildName ? `${approvedChildName} was approved · pay to confirm their place`
    : isPending ? 'Awaiting tutor approval'
    : paymentPending
      ? holdMinutesLeft !== null
        ? `Your seat is held for ${holdMinutesLeft} more minute${holdMinutesLeft === 1 ? '' : 's'}`
        : holdExpiresAt
          // Card hold, clock not read yet (first paint). Honest without a number.
          ? 'Your seat is held until payment completes'
          // Cash: a real hold with no deadline, so none is invented.
          : 'Your place is held until you pay your tutor'
    : isFull ? 'Class full · join the waitlist'
    : awaitingParent ? `${parentLabel} has been asked · no place is being held`
    : gated ? `${parentLabel} approves this · you will not be asked to pay`
    : preorder
      ? `${price > 0 ? `${fmtTTD(price)} today, covering your first month` : 'Free to reserve'} · Classes start ${preorder.firstSession.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}`
    : needsTutorRequest(group) ? 'Tutor approval required'
    : group.require_join_requests ? 'Approved by your tutor · complete payment to join'
    : 'Join instantly · cancel anytime';

  // Asking twice is harmless — the server returns the first request rather than
  // raising a second — but a button that does nothing visible reads as broken,
  // so it is disabled once the ask is in.
  const ctaDisabled = isPending || awaitingParent;

  const handleCta = () => {
    if (group.enrolled) { router.push(openClassHref); return; }
    if (!ctaDisabled) onJoin();
  };

  return (
    <div className="max-w-5xl mx-auto space-y-4 pb-44 sm:pb-28">
      <Link href={browseHref} className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-brand-deep">
        <ArrowLeft className="size-3.5" /> All classes
      </Link>

      <SecuredStatusBanner group={group} />
      <LapsedSpotBanner group={group} />

      {showExplainer && preorder && (
        <Modal onClose={() => setShowExplainer(false)}>
          <SecureSpotExplainer
            preorder={preorder}
            price={price}
            onClose={() => setShowExplainer(false)}
          />
        </Modal>
      )}

      {isPending && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3">
          <div className="size-8 rounded-lg bg-amber-100 grid place-items-center shrink-0">
            <Clock className="size-4 text-amber-700" />
          </div>
          <div>
            <div className="font-semibold text-amber-900 text-sm">Request pending</div>
            <p className="text-xs text-amber-700 mt-0.5">
              Your request to join is waiting for the tutor's approval. You'll get a notification once they respond. Requests expire after 48 hours if unanswered.
            </p>
          </div>
        </div>
      )}

      {/* Hero header with primary action */}
      <section className="overflow-hidden rounded-3xl border border-border bg-gradient-to-br from-brand to-brand-deep text-[#0d2318] shadow-[0_20px_50px_-30px_rgba(16,120,70,0.7)]">
        {group.cover_image && (
          // Banners are authored 4:1 on light washes (lib/utils/bannerCanvas.ts),
          // so they get their own strip above the hero rather than sitting behind
          // it — a scrim dark enough to carry white type would bury the artwork.
          // Classes with no banner keep the plain brand gradient.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={group.cover_image}
            alt=""
            className="block w-full object-cover"
            style={{ aspectRatio: '4 / 1' }}
          />
        )}
        <div className="grid gap-4 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-8">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wide">
              {group.subject && (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-1 backdrop-blur">
                  <BookOpen className="size-3" /> {group.subject}
                </span>
              )}
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-1 backdrop-blur">
                <Users className="size-3" /> Group class
              </span>
              {promo ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-2 py-1 text-amber-900 backdrop-blur">
                  🏷 {promoLabel(promo)}
                </span>
              ) : capacity.kind === 'spots_left' ? (
                // Scarcity is stated only once it is real. The old badge
                // announced "25 seats left" on an empty class, which told a
                // visitor the room was empty in the loudest place on the page.
                <span className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2 py-1 backdrop-blur',
                  isLow ? 'bg-coral-soft/25 text-white' : 'bg-white/15'
                )}>
                  {isLow ? <Flame className="size-3" /> : <Sparkles className="size-3" />}
                  {capacity.label}
                </span>
              ) : !isFull ? null : (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-1 backdrop-blur">Class full</span>
              )}
            </div>

            <h1 className="mt-2 text-2xl font-black leading-tight tracking-tight sm:text-3xl">{group.name}</h1>
            {group.description && (
              <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-white/85 line-clamp-3">{group.description}</p>
            )}

            {/* Tutor row */}
            {group.tutor && (
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                <Link href={tutorHref} className="flex items-center gap-2 hover:opacity-90">
                  {group.tutor.avatar_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={group.tutor.avatar_url} alt={tutorName} className="size-8 rounded-full object-cover ring-2 ring-white/40" />
                  ) : (
                    <div className="size-8 rounded-full bg-white/20 grid place-items-center text-[11px] font-bold ring-2 ring-white/40">{tutorInitials}</div>
                  )}
                  <div className="leading-tight">
                    <div className="flex items-center gap-1 font-semibold">
                      {tutorName}
                      {group.tutor.verified && <BadgeCheck className="size-3.5 text-mint" />}
                    </div>
                    <div className="text-[10px] text-white/70">View profile</div>
                  </div>
                </Link>
                {hasRatings && (
                  <div className="flex items-center gap-1 text-white/85">
                    <Star className="size-3.5 fill-coral text-coral" />
                    <span className="font-semibold">{ratingAvg.toFixed(1)}</span>
                    <span className="text-white/70">({reviewTotal})</span>
                  </div>
                )}
                {sessionSummary && (
                  <div className="flex items-center gap-1 text-white/85">
                    <Clock className="size-3.5" /> {sessionSummary}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Primary action block — desktop (mobile uses the sticky bar) */}
          <div className="hidden lg:block rounded-2xl bg-background p-4 text-ink shadow-lg lg:min-w-[260px]">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-2xl font-black tracking-tight">
                  {price > 0 ? (
                    discountedPrice !== null ? (
                      <span className="flex items-baseline gap-1.5">
                        {fmtTTD(discountedPrice)}
                        <span className="text-sm font-semibold line-through text-muted-foreground">{fmtTTD(price)}</span>
                      </span>
                    ) : (
                      fmtTTD(price)
                    )
                  ) : (
                    <span className="text-brand-deep">Free</span>
                  )}
                  {price > 0 && <span className="text-xs font-semibold text-muted-foreground">{course ? ` ${perLabel}` : `/${perLabel}`}</span>}
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <span>{ctaCaption}</span>
                  {preorder && (
                    <button
                      type="button"
                      onClick={() => setShowExplainer(true)}
                      aria-label="What does securing your spot mean?"
                      className="grid size-4 shrink-0 place-items-center rounded-full border border-border text-[9px] font-bold text-muted-foreground transition hover:border-brand hover:text-brand-deep"
                    >
                      i
                    </button>
                  )}
                </div>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-semibold text-brand-deep">
                <ShieldCheck className="size-3" /> Secure
              </span>
            </div>
            <button
              onClick={handleCta}
              disabled={ctaDisabled}
              className={cn(
                'mt-3 inline-flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-bold transition disabled:opacity-60 disabled:cursor-not-allowed',
                group.enrolled ? 'bg-brand text-[#0d2318] hover:bg-brand-deep'
                  : isFull ? 'bg-ink text-white hover:opacity-90'
                  : 'bg-brand text-[#0d2318] shadow-[0_8px_20px_-8px_rgba(16,120,70,0.8)] hover:bg-brand-deep'
              )}
            >
              {group.enrolled ? <CheckCircle2 className="size-4" /> : isFull && !isPending ? <Lock className="size-4" /> : gated ? <ShieldCheck className="size-4" /> : null}
              {ctaLabel}
              {!group.enrolled && !ctaDisabled && !isFull && <ChevronRight className="size-4" />}
            </button>
            {/* iTutor credits the visitor can put toward this class. Renders
                nothing signed out, before launch, or with no balance. */}
            {!group.enrolled && (
              <div className="mt-2 flex justify-center">
                <BalanceChip />
              </div>
            )}
            <div className="mt-2 flex items-center justify-between text-[10px] text-muted-foreground">
              <span className={capacity.kind === 'spots_left' ? 'font-semibold text-coral' : undefined}>
                {capacity.kind === 'hidden' ? '' : capacity.label}
              </span>
              {nextSession && <span>Starts {formatShort(nextSession.start)}</span>}
            </div>
            {/* The fill bar goes with the count: a bar sitting at 0% is the
                same discouraging signal in a different form. */}
            {capacity.kind !== 'hidden' && (
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
                <div className={cn('h-full rounded-full', isLow ? 'bg-coral' : 'bg-brand')} style={{ width: `${seatsPct}%` }} />
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Main grid */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        {/* LEFT column */}
        <div className="flex flex-col gap-4">
          {/* About + at-a-glance */}
          <section className="rounded-3xl border border-border bg-background p-5">
            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-ink">About this class</h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                  {group.description || 'The tutor has not added a description for this class yet.'}
                </p>
                {tags.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {tags.map((t) => (
                      <span key={t} className="rounded-full bg-mint px-2.5 py-1 text-[11px] font-semibold text-brand-deep">{t}</span>
                    ))}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 md:min-w-[240px]">
                {stats.slice(0, 4).map((s) => <MiniStat key={s.label} label={s.label} value={s.value} />)}
              </div>
            </div>
          </section>

          {/* Class channels — info only until enrolled */}
          {(group.has_whatsapp_group || group.has_google_classroom) && (
            <section className="rounded-3xl border border-border bg-background p-5 space-y-3">
              <h3 className="text-base font-bold text-ink">Class channels</h3>
              {group.enrolled && (group.whatsapp_link || group.google_classroom_link) ? (
                <>
                  <p className="text-xs text-muted-foreground">Join your tutor's external channels for announcements and materials.</p>
                  <div className="flex flex-wrap gap-2">
                    {group.whatsapp_link && (
                      <a href={group.whatsapp_link} target="_blank" rel="noreferrer"
                        className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-[#25D366] text-white text-sm font-semibold hover:opacity-90">
                        <MessageSquare className="size-4" /> WhatsApp group
                      </a>
                    )}
                    {group.google_classroom_link && (
                      <a href={group.google_classroom_link} target="_blank" rel="noreferrer"
                        className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-ink text-white text-sm font-semibold hover:opacity-90">
                        <Globe className="size-4" /> Google Classroom
                      </a>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex items-start gap-3">
                  <div className="size-8 rounded-lg bg-muted grid place-items-center shrink-0">
                    {group.has_whatsapp_group && !group.has_google_classroom
                      ? <MessageSquare className="size-4 text-muted-foreground" />
                      : <Globe className="size-4 text-muted-foreground" />}
                  </div>
                  <div>
                    <p className="text-sm font-medium text-ink">
                      This class uses {[group.has_whatsapp_group && 'a WhatsApp group', group.has_google_classroom && 'Google Classroom'].filter(Boolean).join(' and ')}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">Join the class to access the group link.</p>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Tutor */}
          {group.tutor && (
            <section className="rounded-3xl border border-border bg-background p-5">
              <div className="flex items-start gap-4">
                {group.tutor.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={group.tutor.avatar_url} alt={tutorName} className="size-14 shrink-0 rounded-2xl object-cover" />
                ) : (
                  <div className="size-14 shrink-0 rounded-2xl bg-gradient-to-br from-brand to-emerald-400 grid place-items-center text-[#0d2318] font-bold">{tutorInitials}</div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-ink">{tutorName}</h3>
                    {group.tutor.verified && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-semibold text-brand-deep">
                        <BadgeCheck className="size-3" /> Verified
                      </span>
                    )}
                  </div>
                  {hasRatings && (
                    <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                      <Star className="size-3 fill-coral text-coral" />
                      <span className="font-semibold text-ink">{ratingAvg.toFixed(1)}</span>
                      <span>· {reviewTotal} review{reviewTotal !== 1 ? 's' : ''}</span>
                    </div>
                  )}
                </div>
                <Link href={tutorHref}
                  className="hidden shrink-0 rounded-full border border-border bg-background px-3 py-1.5 text-[11px] font-semibold text-ink transition hover:bg-mint sm:inline-flex">
                  View profile
                </Link>
              </div>
            </section>
          )}

          {/* Reviews */}
          <section className="rounded-3xl border border-border bg-background p-5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-ink">Ratings &amp; reviews</h3>
                {hasRatings ? (
                  <div className="mt-0.5 flex items-center gap-1 text-xs">
                    <Star className="size-3.5 fill-coral text-coral" />
                    <span className="font-semibold text-ink">{ratingAvg.toFixed(1)}</span>
                    <span className="text-muted-foreground">· {reviewTotal} review{reviewTotal !== 1 ? 's' : ''}</span>
                  </div>
                ) : (
                  <div className="mt-0.5 text-xs text-muted-foreground">No reviews yet</div>
                )}
              </div>
              {reviews.length > 4 && (
                <button onClick={() => setShowAllReviews((v) => !v)} className="text-xs font-medium text-brand-deep hover:underline">
                  {showAllReviews ? 'Show less' : 'See all'}
                </button>
              )}
            </div>
            {categoryReviews.length > 0 && (
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                {categoryCards.map((c) => {
                  const Icon = c.icon;
                  return (
                    <div key={c.label} className="rounded-2xl border border-border bg-muted/50 p-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                        <span className="size-6 rounded-lg bg-brand/10 text-brand-deep grid place-items-center"><Icon className="size-3.5" /></span>
                        {c.label}
                      </div>
                      <div className="mt-2 flex items-center gap-1.5">
                        <span className="text-lg font-bold text-ink tabular-nums">{c.value.toFixed(1)}</span>
                        <StarRow value={c.value} size={12} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {reviews.length > 0 && (
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                {shownReviews.map((r) => (
                  <div key={r.id} className="rounded-2xl bg-muted p-3">
                    <div className="flex items-center gap-1 text-xs">
                      {Array.from({ length: Math.max(0, Math.min(5, r.rating)) }).map((_, i) => (
                        <Star key={i} className="size-3 fill-coral text-coral" />
                      ))}
                      <span className="ml-1 font-semibold text-ink">{firstName(r.reviewer_name)}</span>
                    </div>
                    {r.comment && <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{r.comment}</p>}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* RIGHT column — schedule */}
        <aside className="flex flex-col gap-4 lg:sticky lg:top-4 lg:self-start">
          {recurringDays.size > 0 && (
            <div className="rounded-3xl border border-border bg-background p-4">
              <div className="flex items-center gap-1.5">
                <Calendar className="size-4 text-brand-deep" />
                <h3 className="text-sm font-bold text-ink">Meets on</h3>
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">Recurring class days</p>
              <div className="mt-2.5">
                <WeekdayChips days={recurringDays} />
              </div>
            </div>
          )}

          {nextSession ? (
            <div className="overflow-hidden rounded-3xl border border-brand/40 bg-background">
              <div className="flex items-center justify-between bg-brand-soft px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-brand-deep">
                <span className="inline-flex items-center gap-1.5"><Sparkles className="size-3.5" /> Next class</span>
                <StatusPill status={nextSession.status} />
              </div>
              <div className="p-4">
                <h4 className="text-sm font-bold text-ink">{nextSession.title}</h4>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1"><Calendar className="size-3.5" /> {formatFull(nextSession.start)}</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1"><Clock className="size-3.5" /> {formatTimeRange(nextSession.start, nextSession.durationMin)}</span>
                </div>
                {group.enrolled ? (
                  <Link href={openClassHref}
                    className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-2xl bg-ink px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90">
                    Open class
                  </Link>
                ) : (
                  <button onClick={handleCta} disabled={ctaDisabled}
                    className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-2xl bg-brand px-4 py-2.5 text-sm font-semibold text-[#0d2318] transition hover:bg-brand-deep disabled:opacity-60">
                    {isPending ? 'Request pending'
                      : paymentPending ? 'Complete payment'
                      : isFull ? 'Join the waitlist'
                      : awaitingParent ? 'Waiting on your parent'
                      : gated ? 'Ask parent to enrol'
                      : group.require_join_requests ? 'Request to attend'
                      : 'Enrol to attend'}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-3xl border border-border bg-background p-4">
              <h3 className="text-sm font-bold text-ink">Schedule</h3>
              {scheduleText ? (
                <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-muted-foreground">{scheduleText}</p>
              ) : (
                <p className="mt-1.5 text-xs text-muted-foreground">Schedule to be announced by the tutor.</p>
              )}
            </div>
          )}

          {/* ── Where it meets ──────────────────────────────────────────────
              Only rendered for a class that meets somewhere. An online class
              already says so everywhere else, and a card reading "Online" on
              every class in the catalogue is noise. */}
          {group.venue && group.class_format && group.class_format !== 'online' ? (
            <div className="rounded-3xl border border-border bg-background p-4">
              <div className="flex items-center gap-2">
                <MapPin aria-hidden className="h-4 w-4 shrink-0 text-brand-deep" />
                <h3 className="text-sm font-bold text-ink">
                  {group.class_format === 'hybrid' ? 'Meets in person or online' : 'Where it meets'}
                </h3>
              </div>

              <p className="mt-2 text-xs font-semibold text-ink">
                {group.venue.name}
                {group.venue.region ? (
                  <span className="font-normal text-muted-foreground">
                    {' · '}
                    {group.venue.region.name}
                  </span>
                ) : null}
              </p>

              {group.venue.address_line ? (
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {group.venue.address_line}
                </p>
              ) : group.venue.address_hidden ? (
                // Says WHY rather than showing a gap. The area is above, so the
                // family can already tell whether it is reachable; what is
                // withheld is only the doorstep.
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  The full address is shared once you join.
                </p>
              ) : null}

              {group.venue.access_instructions ? (
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {group.venue.access_instructions}
                </p>
              ) : null}
              {group.venue.arrival_notes ? (
                <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-muted-foreground">
                  {group.venue.arrival_notes}
                </p>
              ) : null}

              {/* Per-seat availability, only when the class genuinely offers a
                  choice. On a physical-only class the single row says nothing the
                  capacity line above has not already said. */}
              {group.class_format === 'hybrid' && offeredSeats.length > 1 ? (
                <ul className="mt-3 space-y-1 border-t border-border pt-3">
                  {offeredSeats.map(s => (
                    <li key={s.seat} className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">
                        {s.seat === 'physical' ? 'In person' : 'Online'}
                      </span>
                      <span className={s.full ? 'font-semibold text-coral' : 'text-ink'}>
                        {s.full
                          ? 'Full'
                          : s.remaining === null
                            ? 'Open'
                            : `${s.remaining} left`}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {/* Upcoming schedule agenda */}
          {agenda.length > 0 && (
            <div className="rounded-3xl border border-border bg-background">
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <div>
                  <h3 className="text-sm font-bold text-ink">Upcoming classes</h3>
                  <p className="text-[11px] text-muted-foreground">Class times in {AST_LABEL} · Trinidad &amp; Tobago</p>
                </div>
              </div>
              <ul className="divide-y divide-border">
                {agenda.slice(0, 6).map((s) => (
                  <li key={s.id} className="flex items-center gap-3 px-4 py-3">
                    <DateBadge date={s.start} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-xs font-semibold text-ink">{s.title}</p>
                        <StatusPill status={s.status} compact />
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {formatTimeRange(s.start, s.durationMin)} · {relativeTime(s.start)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>

      {/* Mobile sticky action bar */}
      <div className="fixed bottom-[4.5rem] left-0 right-0 z-40 border-t border-border bg-background/95 px-3 py-2 backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-5xl items-center gap-2">
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-sm font-bold text-ink">
              {price > 0 ? (
                <>
                  {fmtTTD(discountedPrice ?? price)}
                  <span className="text-[10px] font-medium text-muted-foreground">{course ? ` ${perLabel}` : `/${perLabel}`}</span>
                </>
              ) : (
                <span className="text-brand-deep">Free</span>
              )}
            </div>
            <div className="truncate text-[10px] text-muted-foreground">{ctaCaption}</div>
          </div>
          <button
            onClick={handleCta}
            disabled={ctaDisabled}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 rounded-2xl px-5 py-2.5 text-sm font-bold transition disabled:opacity-60 disabled:cursor-not-allowed',
              group.enrolled ? 'bg-brand text-[#0d2318] hover:bg-brand-deep'
                : isFull ? 'bg-ink text-white hover:opacity-90'
                : 'bg-brand text-[#0d2318] hover:bg-brand-deep'
            )}
          >
            {group.enrolled && <CheckCircle2 className="size-4" />}
            {isFull && !group.enrolled && !isPending && <Lock className="size-4" />}
            {ctaLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─── Small presentational pieces ────────────────────── */

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border bg-mint/40 px-3 py-2">
      <div className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="text-xs font-bold text-ink">{value}</div>
    </div>
  );
}

function DateBadge({ date }: { date: Date }) {
  return (
    <div className="grid size-11 shrink-0 place-items-center rounded-2xl border border-border bg-background text-center leading-tight">
      <div>
        <div className="text-[9px] font-bold uppercase text-brand-deep">{formatAstDate(date, { month: 'short' })}</div>
        <div className="text-sm font-black text-ink">{astDayOfMonth(date)}</div>
      </div>
    </div>
  );
}

function StatusPill({ status, compact = false }: { status: AgendaItem['status']; compact?: boolean }) {
  const map: Record<AgendaItem['status'], { label: string; cls: string }> = {
    live: { label: 'Live now', cls: 'bg-coral text-white' },
    soon: { label: 'Starting soon', cls: 'bg-peach text-amber-800' },
    scheduled: { label: 'Scheduled', cls: 'bg-mint text-brand-deep' },
  };
  const { label, cls } = map[status];
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full font-semibold', compact ? 'px-1.5 py-0 text-[9px]' : 'px-2 py-0.5 text-[10px]', cls)}>
      {status === 'live' && <span className="size-1.5 animate-pulse rounded-full bg-white" />}
      {label}
    </span>
  );
}

function InfoRow({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div>
        <div className="text-[11px] uppercase tracking-wider font-bold text-muted-foreground">{label}</div>
        <div className="text-sm text-ink font-medium">{children}</div>
      </div>
    </div>
  );
}

/* ─── Join flow ──────────────────────────────────────── */

/**
 * What a student with a secured spot sees on the class page.
 *
 * Three states, because "you're in" stops being the whole story as the paid
 * month runs out:
 *
 *   before the last week  — reassurance: you're in, here's when it's covered to
 *   final week / passed   — the ask: continue, or your place ends
 *
 * The prompt is opt-in by design. Nothing renews on its own, so if this is not
 * shown (or is ignored) the student is never charged — which is the correct
 * failure mode, but also why it has to be prominent.
 */
/**
 * What a student sees when their secured month ran out and they did not
 * continue.
 *
 * Shown instead of the ordinary join CTA, which on its own left them staring
 * at "Join instantly" on a class they had already paid for and been removed
 * from, with nothing saying why. The explanation and the way back are the same
 * panel on purpose: the only useful thing to do here is subscribe.
 */
function LapsedSpotBanner({ group }: { group: GroupData }) {
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState('');
  // Never shown over a live place. A student who lapsed and came back keeps the
  // old COMPLETED row forever, and this must not haunt the class they rejoined.
  if (!group.lapsed_secure_spot || group.secured || group.enrolled) return null;

  const releaseDate = group.lapsed_secure_spot.releaseDate;
  const price = group.price_monthly ?? 0;
  const dateLabel = releaseDate
    ? new Date(`${releaseDate}T00:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    : null;

  const handleSubscribe = async () => {
    setSubmitting(true); setErr('');
    try {
      const res = await fetch(`/api/groups/${group.id}/subscribe`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (data.checkout_url) { window.location.href = data.checkout_url; return; }
      if (data.parent_approval_required) {
        setErr('Sent to your parent — rejoining this class is theirs to approve.');
        return;
      }
      throw new Error(data.error || 'Could not start your subscription. Please try again.');
    } catch (e: any) {
      setErr(e?.message ?? 'Could not start your subscription. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-2xl border border-brand/30 bg-brand-soft/50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <CreditCard className="mt-0.5 size-5 shrink-0 text-brand-deep" />
          <div>
            <div className="text-sm font-bold text-ink">Your paid month has ended</div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              You paid for your first month up front when you secured your spot
              {dateLabel ? <>, and it ran until <strong className="text-ink">{dateLabel}</strong></> : null}.
              {' '}Nothing was charged after that, so your place was released. Subscribe to pick
              the class back up{price > 0 ? <> for {fmtTTD(price)} a month</> : null} — cancel any time.
            </p>
            {err && <p className="mt-1 text-xs font-semibold text-rose-700">{err}</p>}
          </div>
        </div>
        <button
          onClick={handleSubscribe}
          disabled={submitting}
          className="rounded-2xl bg-brand px-4 py-2.5 text-sm font-semibold text-[#0d2318] transition hover:bg-brand-deep disabled:opacity-60"
        >
          {submitting ? 'Starting…' : 'Subscribe to continue'}
        </button>
      </div>
    </div>
  );
}

function SecuredStatusBanner({ group }: { group: GroupData }) {
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState('');
  if (!group.secured) return null;

  const releaseDate = group.secured.releaseDate;
  const price = group.price_monthly ?? 0;
  const endsAt = releaseDate ? new Date(`${releaseDate}T23:59:59-04:00`).getTime() : null;
  const daysLeft = endsAt ? Math.ceil((endsAt - Date.now()) / 86_400_000) : null;

  // A class finishing inside the first month was bought outright — there is
  // nothing to continue, so never ask.
  const shortClass = !!(group.end_date && releaseDate && group.end_date <= releaseDate);
  const asking = !shortClass && daysLeft !== null && daysLeft <= 7;

  const dateLabel = releaseDate
    ? new Date(`${releaseDate}T00:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    : null;

  const handleContinue = async () => {
    setSubmitting(true); setErr('');
    try {
      const res = await fetch(`/api/groups/${group.id}/subscribe`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (data.checkout_url) { window.location.href = data.checkout_url; return; }
      // Continuing costs money, so it is the parent's to decide too. Their
      // request has been raised; this is not a failure to report as one.
      if (data.parent_approval_required) {
        setErr('Sent to your parent — continuing this class is theirs to approve.');
        return;
      }
      throw new Error(data.error || 'Could not continue this class. Please try again.');
    } catch (e: any) {
      setErr(e?.message ?? 'Could not continue. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!asking) {
    return (
      <div className="rounded-2xl border border-brand/30 bg-brand-soft/50 p-4">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-brand-deep" />
          <div>
            <div className="text-sm font-bold text-ink">Your spot is secured</div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              {shortClass
                ? <>You&apos;ve paid for this class in full{dateLabel ? <> — it runs until {dateLabel}</> : null}. There&apos;s nothing further to pay.</>
                : <>You&apos;ve paid for your first month{dateLabel ? <>, which runs until <strong className="text-ink">{dateLabel}</strong></> : null}. We&apos;ll ask before then whether you&apos;d like to continue — nothing is charged automatically.</>}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <Clock className="mt-0.5 size-5 shrink-0 text-amber-700" />
          <div>
            <div className="text-sm font-bold text-amber-900">
              {daysLeft !== null && daysLeft > 0
                ? `Your first month ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`
                : 'Your first month has ended'}
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-amber-900">
              {dateLabel && <>Your paid month runs to <strong>{dateLabel}</strong>. </>}
              Continue to keep your place{price > 0 ? <> for {fmtTTD(price)} a month</> : null} — you
              can cancel any time. If you do nothing, your place simply ends.
            </p>
            {err && <p className="mt-1 text-xs font-semibold text-rose-700">{err}</p>}
          </div>
        </div>
        <button
          onClick={handleContinue}
          disabled={submitting}
          className="rounded-2xl bg-ink px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
        >
          {submitting ? 'Starting…' : 'Continue this class'}
        </button>
      </div>
    </div>
  );
}

/**
 * The (i) copy.
 *
 * This is the platform's primary defence if a student disputes the charge, so
 * it states the four things a dispute turns on: what the money buys, when the
 * class starts, that the money is held until the month is taught, and what
 * happens next. Written to be true of what the code actually does — the
 * refund-on-tutor-cancellation promise is honoured by the webhook and the
 * class-deletion path, not by goodwill.
 */
function SecureSpotExplainer({
  preorder,
  price,
  onClose,
}: {
  preorder: { firstSession: Date; releaseDate: string; shortClass: boolean };
  price: number;
  onClose: () => void;
}) {
  const startLabel = preorder.firstSession.toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric',
  });
  const endLabel = new Date(`${preorder.releaseDate}T00:00:00`).toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric',
  });

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-bold text-ink">What “secure your spot” means</h2>
        <button onClick={onClose} aria-label="Close" className="text-muted-foreground hover:text-ink">
          <X className="size-5" />
        </button>
      </div>

      <div className="space-y-3 text-sm leading-relaxed text-muted-foreground">
        <p>
          {price > 0 ? (
            <>You&apos;re paying for your <strong className="text-ink">first month of classes</strong> now, which reserves your place.</>
          ) : (
            <>You&apos;re reserving your place in this class. It&apos;s free.</>
          )}{' '}
          Classes start <strong className="text-ink">{startLabel}</strong>.
        </p>

        {price > 0 && (
          <p>
            Your payment is <strong className="text-ink">held by iTutor</strong> until your first month
            of classes has been taught. If the tutor cancels the class before it
            starts, you&apos;ll be refunded automatically.
          </p>
        )}

        {preorder.shortClass ? (
          <p>
            This class runs until <strong className="text-ink">{endLabel}</strong>. This is a one-time
            payment — there&apos;s nothing further to pay.
          </p>
        ) : (
          <p>
            After your first month (until <strong className="text-ink">{endLabel}</strong>), you&apos;ll be
            asked whether you&apos;d like to continue.{' '}
            <strong className="text-ink">Nothing is charged automatically</strong> — you choose.
          </p>
        )}
      </div>

      <button
        onClick={onClose}
        className="w-full rounded-2xl bg-ink px-4 py-3 text-sm font-semibold text-white transition hover:opacity-90"
      >
        Got it
      </button>
    </div>
  );
}

export function JoinFlow({ group, onBack, onSuccess, profile, hasLinkedParent, parentGate = null, couponCode = null, onCouponRejected }: {
  group: GroupData;
  onBack: () => void;
  onSuccess: (step: Step) => void;
  profile: any;
  hasLinkedParent: boolean;
  parentGate?: ParentGate | null;
  /** A class coupon from the share link (?coupon=). Sent to the subscribe checkout. */
  couponCode?: string | null;
  /** Checkout refused the coupon: the page forgets it so the next press pays the normal price. */
  onCouponRejected?: () => void;
}) {
  // ── Which seats this class has, and which one is being bought ─────────────
  //
  // Server-computed (lib/utils/seatCapacity via the class GET), so the choice
  // offered here and the capacity gate that will judge it read the same numbers.
  // Cash is offered only when the tutor switched it on AND the class actually
  // meets somewhere — there is no one to hand money to on an online class, and
  // the server enforces the same pair.
  const physicalClasses = usePhysicalClasses();
  const cashAvailable =
    physicalClasses &&
    group.accepts_cash === true && group.class_format && group.class_format !== 'online' &&
    // Cash is a monthly arrangement with the tutor; a crash course is paid once, by card.
    !isCrashCourse(group);
  const [payMethod, setPayMethod] = useState<'card' | 'cash'>('card');

  const openSeats = (group.seat_availability ?? []).filter(s => !s.unavailable && !s.full);
  const seatChoiceNeeded = openSeats.length > 1;
  const [chosenSeat, setChosenSeat] = useState<'online' | 'physical'>(
    // Defaults to the only open seat when there is one, and to online otherwise
    // — which is what every class without migration 242 offers.
    openSeats.length === 1 ? openSeats[0].seat : 'online'
  );

  // Per-seat fullness. The class-level subtraction is arithmetically right
  // (max_students is kept as the sum of the caps by a trigger) and answers the
  // wrong question on a hybrid class: a full room with online space left is not
  // a full class. Falls back to the class total when the server did not report
  // seats, which is correct for an online-only class.
  const offeredSeats = (group.seat_availability ?? []).filter(s => !s.unavailable);
  const isFull =
    offeredSeats.length > 0
      ? offeredSeats.every(s => s.full)
      : group.max_students - group.member_count <= 0;
  const isRequest = needsTutorRequest(group);
  const course = isCrashCourse(group);
  const price = groupPrice(group);
  const promo = course ? null : group.active_promotion;
  const discountedPrice = promo ? Math.round(price * (1 - promo.discount / 100)) : null;
  const effectivePrice = discountedPrice ?? price;
  const hasFeedbackAddon = false; // parent accounts coming soon
  const [wantsFeedback, setWantsFeedback] = useState<boolean | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const totalPrice = effectivePrice + (wantsFeedback && hasFeedbackAddon ? (group.parent_feedback_price ?? 0) : 0);
  const feedbackDecisionRequired = hasFeedbackAddon && hasLinkedParent && wantsFeedback === null;
  const [err, setErr] = useState('');

  const preorder = preorderFor(group);

  // A dependent child does not get a checkout. The whole middle of this modal —
  // the amount, the renewal terms, the refund promise — describes a transaction
  // they are not party to, and showing it to them only to refuse at the end is
  // how someone concludes the site is broken. They see who has to say yes.
  const gated = Boolean(parentGate?.needsParentApproval) && !isFull;
  const parentLabel = parentGate?.parentName ?? 'your parent';

  const cashChosen = payMethod === 'cash' && price > 0 && !isFull;

  // iTutor credits (migration 268): only on a card purchase of a paid class
  // with a seat — not a preorder, a cash request or a parent's ask.
  const [creditChoice, setCreditChoice] = useState<CreditChoice>('none');
  // Read for the credit-month offer below. 'lite' is the cheap shape: the
  // balance only, no ledger or referral payload, because that is all this
  // page needs to decide what to send.
  const { data: creditData } = useCredits('lite');
  const creditBalance = creditData?.wallet?.available ?? 0;
  // Credits buy months; a crash course is not offered them (v1).
  const creditsOffered = price > 0 && !isFull && !gated && !cashChosen && !preorder && !course;
  const usingCredits = creditsOffered ? creditChoice : 'none';

  const heading = isFull ? 'Join the waitlist'
    : gated ? `Ask ${parentLabel}`
    : preorder ? 'Secure your spot'
    : isRequest ? 'Request to join'
    : 'Confirm your enrolment';

  const confirmLabel = isFull ? 'Add me to the waitlist'
    : gated ? 'Ask parent to enrol'
    : preorder
      ? (price > 0 ? `Pay ${fmtTTD(price)} & reserve my place` : 'Reserve my place')
    : isRequest ? 'Send request to tutor'
    // The button must not say "pay" when nothing is being paid here. A cash
    // student is holding a place and settling with the tutor afterwards, and a
    // label promising payment is the kind of small lie that produces a support
    // ticket about a card that was never charged.
    : (payMethod === 'cash' && price > 0) ? 'Hold my place'
    : usingCredits === 'one_month' ? 'Join for one month'
    : 'Confirm & join class';

  const handleConfirm = async () => {
    if (!profile?.id) return;
    setSubmitting(true); setErr('');
    try {
      // The ask, and nothing else. This endpoint cannot enrol or charge, which
      // is why it is safe on a paid class where the join routes are not.
      if (gated) {
        const res = await fetch('/api/student/class-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ groupId: group.id }),
        });
        const data = await res.json();
        if (!res.ok && res.status !== 202) {
          throw new Error(data.error || 'Could not send the request. Please try again.');
        }
        onSuccess('awaiting-parent');
        return;
      }

      // A paid class that takes requests, and this student has not been
      // approved yet: ask first, whatever payment method is selected. The
      // subscribe route raises the request (no charge, no hold) and answers
      // join_requested. Before this, the press went straight to a checkout
      // that refused it, so the request never reached the tutor.
      if (isRequest && price > 0 && !isFull) {
        const res = await fetch(`/api/groups/${group.id}/subscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ seatType: chosenSeat, couponCode: couponCode ?? undefined }),
        });
        const data = await res.json();
        if (data.parent_approval_required) { onSuccess('awaiting-parent'); return; }
        if (data.reason === 'coupon_unavailable') { onCouponRejected?.(); throw new Error(data.error); }
        if (data.join_requested) { onSuccess('awaiting-approval'); return; }
        if (data.checkout_url) { window.location.href = data.checkout_url; return; }
        if (!res.ok) throw new Error(data.error || 'Could not send your request. Please try again.');
        onSuccess('awaiting-approval');
        return;
      }

      // Preorder: a one-time charge for the first month, not a subscription.
      // Free preorders come back confirmed with no Stripe round trip at all.
      if (preorder && !isFull) {
        const res = await fetch(`/api/groups/${group.id}/secure-spot`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        });
        const data = await res.json();
        // 202 from a route that normally returns a checkout: the server found a
        // parent gate this client did not know about (the setting changed under
        // an open tab). It raised the request; say so rather than reporting a
        // payment failure.
        if (data.parent_approval_required) { onSuccess('awaiting-parent'); return; }
        if (!res.ok) throw new Error(data.error || 'Could not reserve your place. Please try again.');
        if (data.checkout_url) { window.location.href = data.checkout_url; return; }
        if (data.free) { onSuccess('joined'); return; }
        throw new Error('Could not start the payment. Please try again.');
      }

      // ── Cash: hold the seat, hand the money over in person ──────────────
      // Deliberately BEFORE the card branch, and a separate endpoint: no Stripe
      // object is created, nothing is charged, and the hold has no expiry
      // because the tutor releases it rather than a timer.
      if (payMethod === 'cash' && price > 0 && !isFull) {
        const res = await fetch(`/api/groups/${group.id}/cash-hold`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ seatType: chosenSeat }),
        });
        const data = await res.json();
        if (data.parent_approval_required) { onSuccess('awaiting-parent'); return; }
        if (!res.ok) throw new Error(data.error || 'Could not hold your place. Please try again.');
        onSuccess('cash-held');
        return;
      }

      // One month paid entirely with credits, done here — no card. Never renews.
      if (usingCredits === 'one_month') {
        const res = await fetch(`/api/groups/${group.id}/credit-month`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // The wallet balance is an OFFER, not an instruction. The server caps
          // it at what the month allows and, when a card charge remains, walks
          // it down until that charge clears the processor minimum — so sending
          // the whole balance is safe and sending less would only ever buy less.
          body: JSON.stringify({ seatType: chosenSeat, useCreditsTtd: creditBalance }),
        });
        const data = await res.json();
        if (data.parent_approval_required) { onSuccess('awaiting-parent'); return; }
        if (!res.ok) throw new Error(data.error || 'Could not use your credits. Please try again.');
        invalidateCredits();
        // Credits covered part of the month: the rest is a card payment, and
        // the seat is held by the PENDING_PAYMENT row until it completes.
        // Only reachable with CREDIT_SUBSIDY_ENABLED on; otherwise the server
        // refuses anything short of full coverage before reaching here.
        if (data.checkout_url) { window.location.href = data.checkout_url; return; }
        if (data.completed) { onSuccess('joined'); return; }
        throw new Error('Could not start the purchase. Please try again.');
      }

      if (price > 0 && !isFull) {
        const res = await fetch(`/api/groups/${group.id}/subscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // The seat they picked. Only meaningful on a hybrid class; the server
          // validates it against what the class actually offers and refuses a
          // seat that does not exist rather than downgrading it, because someone
          // who chose "in person" and got an online seat would find out by
          // turning up at a venue not expecting them.
          // The link's coupon, when there is one; checkout re-validates it.
          body: JSON.stringify({ seatType: chosenSeat, couponCode: couponCode ?? undefined }),
        });
        const data = await res.json();
        if (data.parent_approval_required) { onSuccess('awaiting-parent'); return; }
        if (data.reason === 'coupon_unavailable') { onCouponRejected?.(); throw new Error(data.error); }
        // A class that takes requests: the server raised the request rather
        // than starting a checkout. The tutor approves, then this button pays.
        if (data.join_requested) { onSuccess('awaiting-approval'); return; }
        if (data.checkout_url) { window.location.href = data.checkout_url; return; }
        if (data.waitlisted) { onSuccess('awaiting-approval'); return; }
        if (res.status === 503) throw new Error('Online payments are not available right now. Please contact the tutor directly.');
        if (!res.ok) throw new Error(data.detail ? `${data.error}: ${data.detail}` : (data.error || 'Failed to process enrolment. Please try again.'));
      } else {
        const res = await fetch(`/api/groups/${group.id}/members`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to join');
        // 202 with parent_approval_required: nothing was joined, a request went
        // to the parent. Reporting this as "joined" would be a lie the student
        // acts on.
        if (data.parent_approval_required) { onSuccess('awaiting-parent'); return; }
        const status = data.member?.status;
        if (status === 'pending_approval' || status === 'pending' || isRequest) {
          onSuccess('awaiting-approval');
        } else {
          onSuccess('joined');
        }
        return;
      }
      onSuccess('joined');
    } catch (e: any) {
      setErr(e?.message ?? 'Failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <button onClick={onBack} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-ink">
          <ArrowLeft className="size-4" /> Back
        </button>
        <h1 className="font-bold text-ink">{heading}</h1>
        <button onClick={onBack} aria-label="Close" className="size-8 grid place-items-center rounded-full hover:bg-muted text-muted-foreground">
          <X className="size-4" />
        </button>
      </div>

      <ClassSummaryCard group={group} />

      {gated ? (
        <ParentAskPanel
          parentLabel={parentLabel}
          price={price}
          preorder={Boolean(preorder)}
          requiresTutorApproval={isRequest}
          alreadyPending={Boolean(parentGate?.pending)}
        />
      ) : (
      <>
      {/* Billing. A preorder is a one-time charge for a class that hasn't
          started — describing it as a monthly subscription that renews would
          be false on every line, so the whole block switches. */}
      {/* ── Seat choice ──────────────────────────────────────────────────────
          Only when the class genuinely offers more than one OPEN seat. A picker
          with a single option is a decision the visitor cannot make, and asking
          them to confirm the obvious is how a join flow gains a step for
          nothing. When one kind is full the other is preselected and this does
          not render at all. */}
      {seatChoiceNeeded && (
        <section className="rounded-2xl border border-border bg-background p-5 space-y-3">
          <h2 className="text-sm font-bold text-ink">How will you attend?</h2>
          <div className="space-y-2">
            {openSeats.map((s) => {
              const selected = chosenSeat === s.seat;
              // Per-seat price when the tutor set one, otherwise the class price
              // — which is what the server will charge in that case.
              const seatPrice = s.priceTtd ?? effectivePrice;
              return (
                <button
                  key={s.seat}
                  type="button"
                  onClick={() => setChosenSeat(s.seat)}
                  className={cn(
                    'flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left transition',
                    selected ? 'border-brand bg-brand/5' : 'border-border hover:border-brand/50'
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-2',
                      selected ? 'border-brand' : 'border-border'
                    )}
                  >
                    {selected && <span className="size-2 rounded-full bg-brand" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-ink">
                      {s.seat === 'physical' ? 'In person' : 'Online'}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {s.seat === 'physical'
                        ? group.venue?.region
                          ? `At ${group.venue.name} · ${group.venue.region.name}`
                          : 'At the venue'
                        : 'Join from home'}
                      {s.remaining !== null ? ` · ${s.remaining} left` : ''}
                    </span>
                  </span>
                  {seatPrice > 0 && (
                    <span className="shrink-0 text-xs font-semibold text-ink">
                      {fmtTTD(seatPrice)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {/* The address, and when they get it. Said here because this is the
              moment the choice is being made, not after the money. */}
          {chosenSeat === 'physical' && group.venue?.address_hidden && (
            <p className="text-xs text-muted-foreground">
              You&apos;ll get the full address as soon as you join.
            </p>
          )}
        </section>
      )}

      {/* ── How they pay ────────────────────────────────────────────────────
          Only when the tutor takes cash. ONE EXTRA CHOICE, NO EXTRA STEP — it
          sits in the modal the visitor is already in, per §4. */}
      {cashAvailable && price > 0 && !isFull && (
        <section className="rounded-2xl border border-border bg-background p-5 space-y-3">
          <h2 className="text-sm font-bold text-ink">How would you like to pay?</h2>
          <div className="space-y-2">
            {[
              {
                v: 'card' as const,
                title: 'Pay online now',
                detail: 'Card payment. Your place is confirmed straight away.',
              },
              {
                v: 'cash' as const,
                title: 'Pay your tutor directly',
                // No date, deliberately — the tutor releases the hold, so any
                // deadline shown here would be one nothing enforces.
                detail: 'We hold your place. Pay your tutor in person to confirm it.',
              },
            ].map((opt) => {
              const selected = payMethod === opt.v;
              return (
                <button
                  key={opt.v}
                  type="button"
                  onClick={() => setPayMethod(opt.v)}
                  className={cn(
                    'flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left transition',
                    selected ? 'border-brand bg-brand/5' : 'border-border hover:border-brand/50'
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-2',
                      selected ? 'border-brand' : 'border-border'
                    )}
                  >
                    {selected && <span className="size-2 rounded-full bg-brand" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-ink">{opt.title}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{opt.detail}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {payMethod === 'cash' && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              iTutor does not handle this payment — you pay {group.tutor?.display_name || group.tutor?.full_name || 'your tutor'} directly,
              and they record it.
            </p>
          )}
        </section>
      )}

      {creditsOffered && (
        <CheckoutCreditsChoice groupId={group.id} value={creditChoice} onChange={setCreditChoice} />
      )}

      <section className="rounded-2xl border border-border bg-background p-5 space-y-3">
        <h2 className="font-bold text-ink text-sm">Billing</h2>
        <InfoRow icon={<CreditCard className="size-4 text-brand-deep" />} label="Model">
          {price <= 0
            ? 'Free — no payment required'
            : usingCredits === 'one_month'
              // A credit month is NOT a subscription, and this panel used to
              // say "Monthly subscription" underneath an option that had just
              // promised the opposite.
              ? 'One month, paid with credits'
              : preorder
                ? (preorder.shortClass ? 'One-time payment for the whole class' : 'One-time payment for your first month')
                : course
                  ? 'Crash course · one payment for the whole course'
                  : group.price_monthly ? 'Monthly subscription' : 'Per-session billing'}
        </InfoRow>
        {preorder && (
          <InfoRow icon={<Calendar className="size-4 text-brand-deep" />} label="Classes start">
            {preorder.firstSession.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
          </InfoRow>
        )}
        {price > 0 && (
          <>
            {promo && discountedPrice !== null && (
              <div className="flex items-center gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2">
                <span className="text-xs font-bold text-amber-700">🏷 {promo.discount}% off applied</span>
                <span className="text-xs text-muted-foreground line-through">{fmtTTD(price)}</span>
                <span className="text-xs font-bold text-brand-deep">→ {fmtTTD(discountedPrice)}/mo</span>
              </div>
            )}
            <p className="text-xs text-muted-foreground leading-relaxed">
              {preorder ? (
                <>
                  You&apos;ll be charged <strong className="text-ink">{fmtTTD(totalPrice)} once</strong>, today.
                  {' '}iTutor holds it until your first month has been taught.
                  {preorder.shortClass
                    ? ' This class finishes inside that month, so there is nothing further to pay.'
                    : " Nothing renews automatically — we'll ask before your first month ends."}
                </>
              ) : usingCredits === 'one_month' ? (
                <>
                  This buys <strong className="text-ink">one month</strong> and does not renew, so
                  nothing is charged after it. We&apos;ll remind you before it ends, and your place
                  is held for a week afterwards while you decide whether to subscribe.
                </>
              ) : course ? (
                <>
                  You&apos;ll be charged <strong className="text-ink">{fmtTTD(totalPrice)} once</strong> for the whole
                  course, and never charged again. If the tutor cancels the course or removes you before it ends,
                  you&apos;re refunded in full.
                </>
              ) : (
                <>You&apos;ll be charged {fmtTTD(totalPrice)}{group.price_monthly ? ' each month' : ' per session'}. Cancel any time from your account.</>
              )}
            </p>
          </>
        )}
      </section>

      <section className="rounded-2xl border border-border bg-background p-5 space-y-2">
        <h2 className="font-bold text-ink text-sm">Terms</h2>
        <ul className="text-xs text-muted-foreground space-y-2">
          {preorder ? (
            <>
              <li className="flex items-start gap-2"><Check className="size-3.5 text-brand-deep mt-0.5 shrink-0" /> Your place is held for you from today.</li>
              <li className="flex items-start gap-2"><Check className="size-3.5 text-brand-deep mt-0.5 shrink-0" /> If the tutor cancels the class before it starts, you&apos;re refunded automatically.</li>
              {!preorder.shortClass && (
                <li className="flex items-start gap-2"><Check className="size-3.5 text-brand-deep mt-0.5 shrink-0" /> Nothing is charged automatically after your first month — you choose whether to continue.</li>
              )}
            </>
          ) : (
            <li className="flex items-start gap-2"><Check className="size-3.5 text-brand-deep mt-0.5 shrink-0" /> You can cancel any time from your account.</li>
          )}
          {isRequest && <li className="flex items-start gap-2"><Check className="size-3.5 text-brand-deep mt-0.5 shrink-0" /> The tutor will review your request and respond within 48 hours.</li>}
          {isFull && <li className="flex items-start gap-2"><Check className="size-3.5 text-brand-deep mt-0.5 shrink-0" /> You'll be notified the moment a seat opens — no obligation.</li>}
          <li className="flex items-start gap-2"><Check className="size-3.5 text-brand-deep mt-0.5 shrink-0" /> By joining you agree to iTutor's Terms of Service.</li>
        </ul>
      </section>
      </>
      )}

      {feedbackDecisionRequired && (
        <p className="text-xs text-amber-700 text-center font-medium">Please choose whether to add parent feedback above before continuing.</p>
      )}
      {err && <p className="text-xs text-rose-600 text-center">{err}</p>}

      <button
        onClick={handleConfirm}
        disabled={submitting || feedbackDecisionRequired}
        className="block w-full text-center px-5 py-3 rounded-2xl bg-brand text-[#0d2318] font-semibold hover:bg-brand-deep disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {submitting ? <span className="inline-flex items-center gap-2 justify-center"><Loader2 className="size-4 animate-spin" /> Processing…</span> : confirmLabel}
      </button>
    </div>
  );
}

/**
 * What a dependent child sees instead of a checkout.
 *
 * Three facts, in the order they matter: who has to say yes, that no place is
 * being held while they decide, and — only if there is a price — that paying is
 * not this student's job. The price itself is deliberately not restated as a
 * figure to act on; it belongs in the parent's email, where someone can act on
 * it.
 */
function ParentAskPanel({
  parentLabel,
  price,
  preorder,
  requiresTutorApproval,
  alreadyPending,
}: {
  parentLabel: string;
  price: number;
  preorder: boolean;
  requiresTutorApproval: boolean;
  alreadyPending: boolean;
}) {
  const Line = ({ children }: { children: React.ReactNode }) => (
    <li className="flex items-start gap-2">
      <Check className="size-3.5 text-brand-deep mt-0.5 shrink-0" />
      <span>{children}</span>
    </li>
  );

  return (
    <>
      <section className="rounded-2xl border border-border bg-background p-5 space-y-3">
        <div className="flex items-start gap-3">
          <div className="size-9 rounded-xl bg-brand-soft grid place-items-center shrink-0">
            <ShieldCheck className="size-4 text-brand-deep" />
          </div>
          <div>
            <h2 className="font-bold text-ink text-sm">
              {alreadyPending ? `${parentLabel} already has this` : `${parentLabel} enrols you`}
            </h2>
            <p className="text-xs text-muted-foreground leading-relaxed mt-1">
              {alreadyPending
                ? `You have already asked to join this class. Asking again will not send a second request — it is still with ${parentLabel}.`
                : `Your account is set so that ${parentLabel} approves the classes you join. We will send them this class and let you know what they say.`}
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-border bg-background p-5 space-y-2">
        <h2 className="font-bold text-ink text-sm">What happens next</h2>
        <ul className="text-xs text-muted-foreground space-y-2">
          <Line>{parentLabel} gets an email with the class, the tutor and the price.</Line>
          {price > 0 && (
            <Line>
              You will not be asked to pay.{' '}
              {preorder
                ? 'They pay when they enrol you, and iTutor holds it until the first month has been taught.'
                : 'Paying is part of enrolling you, and that is theirs to do.'}
            </Line>
          )}
          {requiresTutorApproval && <Line>The tutor also accepts who joins, so their yes goes on to the tutor.</Line>}
          <Line>We will email you either way, as soon as they answer.</Line>
        </ul>
      </section>

      {/* The one thing a student reliably gets wrong. Stated as a warning rather
          than a bullet because "I asked" and "I have a place" feel identical
          until the class fills. */}
      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3">
        <Clock className="size-4 text-amber-700 mt-0.5 shrink-0" />
        <p className="text-xs leading-relaxed text-amber-900">
          <strong>No place is being held.</strong> You are not in this class yet, and someone else can
          take the last seat while {parentLabel} decides.
        </p>
      </div>
    </>
  );
}

/* ─── Success screens ────────────────────────────────── */

export function JoinedScreen({ group, kind }: { group: GroupData; kind: 'enrolled' | 'awaiting-approval' | 'awaiting-parent' | 'cash-held' }) {
  const copy = {
    enrolled: {
      icon: <Check className="size-6 text-white" />,
      tone: 'bg-brand',
      title: "You're enrolled!",
      body: "You've been added to the class. Check your class page for the stream and upcoming sessions.",
      next: 'Go to my class',
      href: `/student/classes/${group.id}`,
    },
    'awaiting-approval': {
      icon: <Loader2 className="size-6 text-white animate-spin" />,
      tone: 'bg-amber-500',
      title: 'Request sent!',
      body: `${group.tutor?.display_name || group.tutor?.full_name || 'The tutor'} typically responds within 48 hours. You'll get a notification when they approve.`,
      next: 'Back to explore',
      href: '/student/find-tutors',
    },
    // Held, not paid, and NO DATE. The spec is explicit: the tutor releases a
    // cash hold manually, so there is no deadline the system will enforce and
    // showing one would be a promise nothing keeps. "Pay your tutor to confirm"
    // is the whole instruction.
    'cash-held': {
      icon: <Check className="size-6 text-white" />,
      tone: 'bg-amber-500',
      title: 'Your place is held',
      body: `Pay ${group.tutor?.display_name || group.tutor?.full_name || 'your tutor'} to confirm it. They will mark it as paid and your place becomes permanent.`,
      next: 'Go to my class',
      href: `/student/classes/${group.id}`,
    },
    // The parent's gate, not the tutor's. Said plainly, because a student who
    // thinks they are enrolled will turn up to a class they have no place in.
    'awaiting-parent': {
      icon: <Loader2 className="size-6 text-white animate-spin" />,
      tone: 'bg-amber-500',
      title: 'Sent to your parent',
      body: 'Your parent has to approve this before you can join. They have been emailed, and you will hear as soon as they answer. Your place is not being held in the meantime.',
      next: 'Back to explore',
      href: '/student/find-tutors',
    },
  }[kind];

  return (
    <div className="space-y-5 text-center">
      <div className={cn('mx-auto mt-2 size-14 rounded-2xl grid place-items-center', copy.tone)}>{copy.icon}</div>
      <div>
        <h1 className="text-2xl font-bold text-ink">{copy.title}</h1>
        <p className="text-sm text-muted-foreground mt-2">{copy.body}</p>
      </div>
      <div className="rounded-2xl border border-border bg-background p-4">
        <ClassSummaryCard group={group} />
      </div>
      <Link href={copy.href} className="inline-block px-5 py-3 rounded-2xl bg-ink text-white font-semibold hover:opacity-90">
        {copy.next}
      </Link>
    </div>
  );
}

function ClassSummaryCard({ group }: { group: GroupData }) {
  const gradient = gradientForGroup(group.name);
  const course = isCrashCourse(group);
  const price = groupPrice(group);
  const promo = course ? null : group.active_promotion;
  const discountedPrice = promo ? Math.round(price * (1 - promo.discount / 100)) : null;
  const tutorName = group.tutor?.display_name || group.tutor?.full_name || 'Tutor';
  const schedule = (() => {
    const fromSessions = sessionPatternsToDisplay(withRemainingSessions(group.sessions));
    if (fromSessions) return fromSessions;
    if ((group.sessions ?? []).length > 0) return null;
    const entries = parseScheduleData(group.schedule_data);
    if (entries.length) return scheduleToDisplay(entries);
    return group.schedule_display ?? null;
  })();

  return (
    <div className="flex items-start gap-3">
      <div className={cn('size-12 rounded-2xl grid place-items-center text-2xl shrink-0 bg-gradient-to-br mt-0.5', gradient)}>📚</div>
      <div className="flex-1 min-w-0">
        <div className="font-semibold text-ink">{group.name}</div>
        <div className="text-xs text-muted-foreground">by {tutorName}</div>
        {group.tutor?.id && <TutorCredentials tutorId={group.tutor.id} variant="compact" className="mt-1" />}
        {schedule && (
          <div className="text-xs text-muted-foreground mt-1 whitespace-pre-line leading-relaxed">{schedule}</div>
        )}
      </div>
      <div className="text-right shrink-0">
        {price > 0 ? (
          discountedPrice !== null ? (
            <>
              <div className="font-bold text-brand-deep">{fmtTTD(discountedPrice)}</div>
              <div className="text-[11px] line-through text-muted-foreground">{fmtTTD(price)}</div>
              <div className="text-[11px] text-muted-foreground">/{group.price_monthly ? 'mo' : 'session'}</div>
            </>
          ) : (
            <><div className="font-bold text-ink">{fmtTTD(price)}</div><div className="text-[11px] text-muted-foreground">{course ? 'total · pay once' : `/${group.price_monthly ? 'mo' : 'session'}`}</div></>
          )
        ) : (
          <div className="font-bold text-brand-deep">Free</div>
        )}
      </div>
    </div>
  );
}

/* ─── Helpers ────────────────────────────────────────── */

function buildAgenda(sessions: SessionRow[]): AgendaItem[] {
  const now = Date.now();
  const items: AgendaItem[] = [];
  for (const s of sessions ?? []) {
    for (const o of s.occurrences ?? []) {
      if (o.cancelled_at) continue;
      const start = new Date(o.scheduled_start_at);
      const end = new Date(o.scheduled_end_at);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
      if (end.getTime() < now) continue; // upcoming + in-progress only
      const ms = start.getTime() - now;
      let status: AgendaItem['status'] = 'scheduled';
      if (now >= start.getTime() && now <= end.getTime()) status = 'live';
      else if (ms > 0 && ms <= 30 * 60_000) status = 'soon';
      const durationMin = s.duration_minutes ?? Math.max(15, Math.round((end.getTime() - start.getTime()) / 60_000)) ?? 60;
      items.push({ id: o.id, title: occurrenceTitle(s.title, start), start, end, durationMin, status });
    }
  }
  return items.sort((a, b) => a.start.getTime() - b.start.getTime());
}

function capitalize(s: string) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s;
}

function firstName(name: string) {
  const cleaned = name.replace(/^(Mr\.|Ms\.|Mrs\.|Dr\.)\s*/i, '').trim();
  const parts = cleaned.split(/\s+/);
  return parts[0] || 'Student';
}

// Class dates and times render in AST — the timezone they were authored in —
// so this page agrees with the card copy and the day/time filters. Rendering
// some surfaces viewer-local and others in AST is how a student shows up an
// hour off, or sees the wrong weekday highlighted.
function formatShort(d: Date) {
  return formatAstDate(d, { weekday: 'short', month: 'short', day: 'numeric' });
}
function formatFull(d: Date) {
  return formatAstDate(d, { weekday: 'long', month: 'short', day: 'numeric' });
}
function formatTimeRange(d: Date, mins: number) {
  return formatAstTimeRange(d, mins);
}
function relativeTime(d: Date) {
  const diff = d.getTime() - Date.now();
  const abs = Math.abs(diff);
  const min = Math.round(diff / 60_000);
  const hr = Math.round(diff / 3_600_000);
  const day = Math.round(diff / 86_400_000);
  if (abs < 60 * 60_000) return min >= 0 ? `in ${min}m` : `${-min}m ago`;
  if (abs < 24 * 3_600_000) return hr >= 0 ? `in ${hr}h` : `${-hr}h ago`;
  return day >= 0 ? `in ${day}d` : `${-day}d ago`;
}
