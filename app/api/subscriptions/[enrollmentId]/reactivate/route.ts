// POST /api/subscriptions/[enrollmentId]/reactivate
// For suspended or expired students. Reactivating means subscribing again
// (/api/groups/[groupId]/subscribe), which mints a fresh Stripe Subscription
// and handles capacity and the waitlist. This route only says so.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Params = { params: Promise<{ enrollmentId: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const { enrollmentId } = await params;

    const supabase = await getServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const admin = getServiceClient();

    const { data: enrollment, error: enrErr } = await admin
      .from('group_enrollments')
      .select('id, student_id, group_id, status, billing_provider, current_period_end')
      .eq('id', enrollmentId)
      .single();

    if (enrErr || !enrollment) {
      return NextResponse.json({ error: 'Enrollment not found' }, { status: 404 });
    }

    if (enrollment.student_id !== user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const isExpired =
      enrollment.current_period_end &&
      new Date(enrollment.current_period_end) < new Date();

    if (
      !['SUSPENDED', 'CANCELLED'].includes(enrollment.status) &&
      !isExpired
    ) {
      return NextResponse.json({ error: 'Enrollment is not in a reactivatable state' }, { status: 400 });
    }

    // This route no longer takes payment. Re-subscribing via
    // /api/groups/[groupId]/subscribe starts a fresh Stripe Subscription.
    // A crash course (one_time) is paid once and never charged again: there is
    // no billing to restart. Joining it again goes through the class page.
    if ((enrollment as any).billing_provider === 'one_time') {
      return NextResponse.json(
        {
          error: 'This course was a one-time payment and cannot be reactivated. Join it again from the class page.',
          billing_provider: 'one_time',
          resubscribe_url: `/student/explore/${enrollment.group_id}`,
        },
        { status: 409 }
      );
    }
    return NextResponse.json(
      {
        error: 'Please re-subscribe to this class to restart billing.',
        billing_provider: (enrollment as any).billing_provider,
        resubscribe_url: `/student/explore/${enrollment.group_id}`,
      },
      { status: 409 }
    );

  } catch (err) {
    console.error('[POST /api/subscriptions/[enrollmentId]/reactivate]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
