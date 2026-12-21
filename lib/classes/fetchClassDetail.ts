// One loader for one class, used by the student's explore page and the parent's.
//
// This was the body of ExploreClassDetailPage.fetchGroup. It moved out when the
// parent class page began rendering the SAME <Detail> view: two callers building
// GroupData from the same endpoint by hand is two mappings that drift, and the
// way they drift is a field the parent silently never sees.
//
// Pure — it returns the class or null. Loading state, membership side-effects and
// anything role-specific stay with the caller.

import { supabase } from '@/lib/supabase/client';
import type { GroupData, SessionRow } from '@/components/classes/ClassDetailView';

export interface FetchClassDetailOptions {
  /**
   * Whether this load is a person opening the class page, as opposed to a
   * refresh after an action or a background refetch. Passing true lets the API
   * record a class_viewed event, which is what the marketplace re-engagement
   * campaign triggers on.
   *
   * Opt-in rather than automatic: this loader is also called to re-read a
   * class after joining it, and counting that as a fresh view would tell the
   * campaign someone is still browsing a class they have already joined. The
   * server additionally dedupes to one view per class per 30 minutes, so a
   * caller that passes true on every render cannot inflate the count.
   */
  countAsView?: boolean;
}

export async function fetchClassDetail(
  groupId: string,
  options: FetchClassDetailOptions = {}
): Promise<GroupData | null> {
  try {
  const query = options.countAsView ? '?view=1' : '';
  const res = await fetch(`/api/groups/${groupId}${query}`, { cache: 'no-store' });
  if (!res.ok) return null;
  const payload = await res.json();
  const g = payload?.group ?? payload?.data?.group ?? payload;
  if (!g) return null;

  const tutorObj = Array.isArray(g.tutor) ? g.tutor[0] : g.tutor;

  // Membership comes from the API, which resolves both group_members (free /
  // approval-gated classes) and group_enrollments (paid classes). Doing it
  // server-side means this page can't miss one of the two tables, and there
  // is no window where the CTA renders before membership is known.
  //
  // That endpoint now also reports SECURED and its release_date, which this
  // page used to fetch itself. A subscription is the stronger signal — it
  // means money is changing hands right now — and resolving it server-side
  // is what stops an ACTIVE enrolment alongside group_members.status
  // 'removed' from telling a paying student to "Request to join".
  const vm = g.viewer_membership ?? null;
  const enrolled = !!vm?.enrolled;
  const memberStatus: string | null = vm?.member_status ?? null;
  const paymentPending = !!vm?.payment_pending;
  // Null for a cash hold, which has no timer by design.
  const paymentPendingExpiresAt: string | null = vm?.payment_pending_expires_at ?? null;
  const securedState: { releaseDate: string | null } | null = vm?.secured
    ? { releaseDate: vm.release_date ?? null }
    : null;
  // Their secure-spot month ran out and they did not continue. Resolved by the
  // API from the enrolment, because the member row alone cannot tell this apart
  // from a tutor removing them.
  const lapsedState: { releaseDate: string | null } | null = vm?.lapsed_secure_spot
    ? { releaseDate: vm.lapsed_secure_spot.release_date ?? null }
    : null;


  // Tutor verification + display name (defensive against schema drift)
  let tutorVerified = false;
  let tutorDisplayName: string | null = null;
  if (tutorObj?.id) {
    try {
      const { data: tp } = await supabase
        .from('profiles')
        .select('display_name, tutor_verification_status')
        .eq('id', tutorObj.id)
        .maybeSingle();
      tutorDisplayName = tp?.display_name ?? null;
      tutorVerified = String(tp?.tutor_verification_status ?? '').toUpperCase() === 'VERIFIED';
    } catch { /* non-fatal */ }
  }

  const sessions: SessionRow[] = Array.isArray(g.sessions)
    ? g.sessions.map((s: any) => ({
        id: s.id,
        title: s.title ?? null,
        duration_minutes: s.duration_minutes ?? null,
        recurrence_type: s.recurrence_type ?? null,
        recurrence_days: Array.isArray(s.recurrence_days) ? s.recurrence_days : null,
        start_time: s.start_time ?? null,
        starts_on: s.starts_on ?? null,
        ends_on: s.ends_on ?? null,
        occurrences: Array.isArray(s.occurrences)
          ? s.occurrences
          : Array.isArray(s.group_session_occurrences)
            ? s.group_session_occurrences
            : [],
      }))
    : [];

  return {
    id: g.id,
    name: g.name,
    description: g.description ?? null,
    subject: g.subject ?? null,
    topic: g.topic ?? null,
    form_level: g.form_level ?? null,
    tutor_id: g.tutor_id,
    price_monthly: g.price_monthly ?? null,
    price_per_session: g.price_per_session ?? null,
    pricing_model: g.pricing_model ?? null,
    price_per_course: g.price_per_course != null ? Number(g.price_per_course) : null,
    max_students: g.max_students ?? 20,
    require_join_requests: g.require_join_requests ?? false,
    feedback_mode: g.feedback_mode ?? g.parent_feedback_mode ?? null,
    cover_image: g.cover_image ?? null,
    schedule_display: g.schedule_display ?? null,
    schedule_data: g.schedule_data ?? null,
    class_break: g.class_break ?? null,
    session_length_minutes: g.session_length_minutes ?? g.key_info?.session_length_minutes ?? null,
    session_frequency: g.session_frequency ?? g.recurrence_type ?? g.key_info?.session_frequency ?? null,
    whatsapp_link: g.whatsapp_link ?? g.whatsapp_url ?? null,
    google_classroom_link: g.google_classroom_link ?? null,
    // Public flags (the links themselves only reach members and the tutor).
    has_whatsapp_group: Boolean(g.has_whatsapp_group ?? (g.whatsapp_link || g.whatsapp_url)),
    has_google_classroom: Boolean(g.has_google_classroom ?? g.google_classroom_link),
    average_rating: g.average_rating ?? null,
    tutor: tutorObj ? {
      id: tutorObj.id,
      full_name: tutorObj.full_name ?? null,
      display_name: tutorDisplayName ?? tutorObj.display_name ?? tutorObj.full_name ?? null,
      avatar_url: tutorObj.avatar_url ?? null,
      verified: tutorVerified,
    } : null,
    member_count: g.enrollment_count ?? g.member_count ?? 0,
    enrolled,
    memberStatus,
    paymentPending,
    paymentPendingExpiresAt,
    parent_feedback_price: g.parent_feedback_price ?? null,
    active_promotion: g.active_promotion ?? null,
    sessions,
    secure_spot_enabled: g.secure_spot_enabled === true,
    end_date: g.end_date ?? null,
    secured: securedState,
    lapsed_secure_spot: lapsedState,
    // In person (migration 242). The venue arrives ALREADY FILTERED for this
    // viewer — the API nulls the street address and the notes unless they are
    // enrolled, secured, the tutor, or the class is public-address — so this
    // mapping deliberately passes it straight through rather than re-deciding.
    // Two places deciding who may see an address is one place too many.
    class_format: g.class_format ?? null,
    accepts_cash: g.accepts_cash ?? false,
    venue: g.venue ?? null,
    seat_availability: g.seat_availability ?? null,
  };
  } catch (err) {
    console.error('[fetchClassDetail]', err);
    return null;
  }
}
