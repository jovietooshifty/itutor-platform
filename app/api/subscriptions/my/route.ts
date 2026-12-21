// GET /api/subscriptions/my
// Returns all SUBSCRIPTION enrollments for the authenticated student,
// joined with group name and cover image.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest) {
  try {
    const supabase = await getServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const admin = getServiceClient();

    // Two tiers. The seat and format columns arrive in migration 242, and a
    // missing column fails the WHOLE select — which here would show a
    // student no subscriptions at all rather than subscriptions without a
    // seat control.
    const SUB_TAIL = `
        current_period_start, current_period_end,
        next_payment_due_at, grace_period_ends_at,
        cancel_at_period_end, cancelled_at,
        last_paid_at, reminder_count,
        pending_payment_expires_at,
        release_date,
        enrolled_at, updated_at,
      `;
    const GROUP_BASE = `
        group:groups!group_id (
          id, name, cover_image, subject, tutor_id, end_date,
          tutor:profiles!tutor_id ( id, full_name, avatar_url )
        )
      `;
    const GROUP_FULL = `
        group:groups!group_id (
          id, name, cover_image, subject, tutor_id, end_date,
          class_format, price_online_ttd, price_physical_ttd,
          venue:venues(id, name, region:regions(id, name)),
          tutor:profiles!tutor_id ( id, full_name, display_name, avatar_url )
        )
      `;
    const HEAD_FULL = `
        id, group_id, status, payment_status, seat_type, billing_provider,
        plan_price_ttd, original_price_ttd, discount_percent,`;
    const HEAD_BASE = `
        id, group_id, status, payment_status,
        plan_price_ttd, original_price_ttd, discount_percent,`;

    let data: any[] | null = null;
    let error: any = null;
    for (const cols of [
      HEAD_FULL + SUB_TAIL + GROUP_FULL,
      HEAD_BASE + SUB_TAIL + GROUP_BASE,
    ]) {
      const res = await admin
        .from('group_enrollments')
        .select(cols)
        .eq('student_id', user.id)
        .eq('enrollment_type', 'SUBSCRIPTION')
        // An abandoned "Secure your spot" hold the student never paid
        // (lib/payments/staleSecureSpotHold) is not a subscription they had
        // and stopped — showing it under Past subscriptions reads as a
        // cancelled class they never actually held. .neq() alone would drop
        // every row here, since almost all have removal_reason NULL and
        // PostgREST's <> excludes NULLs — hence the explicit .is.null half.
        .or('removal_reason.is.null,removal_reason.neq.stale_secure_spot_hold')
        .order('enrolled_at', { ascending: false });
      if (!res.error) { data = (res.data ?? []) as any[]; error = null; break; }
      error = res.error;
      const missing = String(res.error.code) === '42703' || String(res.error.code) === 'PGRST204';
      if (!missing) break;
    }

    if (error) throw error;

    const enrollments = data ?? [];

    // Determine which active enrollments already have an advance renewal paid
    // A PAID subscription_renewal payment whose created_at > current_period_start indicates the
    // student has already paid for the next cycle while still in the current one.
    const activeIds = enrollments
      .filter((e) => e.status === 'ACTIVE' && e.current_period_start)
      .map((e) => e.id);

    const advancePaidSet = new Set<string>();
    if (activeIds.length > 0) {
      const { data: renewalPayments } = await admin
        .from('subscription_payments')
        .select('enrollment_id, created_at')
        .in('enrollment_id', activeIds)
        .eq('type', 'subscription_renewal')
        .eq('status', 'PAID');

      for (const p of (renewalPayments ?? [])) {
        const enr = enrollments.find((e) => e.id === p.enrollment_id);
        if (enr?.current_period_start && new Date(p.created_at) > new Date(enr.current_period_start)) {
          advancePaidSet.add(p.enrollment_id);
        }
      }
    }

    const subscriptions = enrollments.map((e) => ({
      ...e,
      next_cycle_paid: advancePaidSet.has(e.id),
    }));

    return NextResponse.json({ subscriptions });

  } catch (err) {
    console.error('[GET /api/subscriptions/my]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
