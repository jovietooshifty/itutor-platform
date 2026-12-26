// GET /api/subscriptions/[enrollmentId]/renew
// Where the "Renew" / "Reactivate" links in the app, emails and notifications
// land. Nothing is renewed by hand any more: Stripe renews its own
// subscriptions, and an older manually-billed one is replaced by subscribing
// again.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Params = { params: Promise<{ enrollmentId: string }> };

export async function GET(req: NextRequest, { params }: Params) {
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
      .select('id, student_id, group_id, status, billing_provider')
      .eq('id', enrollmentId)
      .single();

    if (enrErr || !enrollment) {
      return NextResponse.json({ error: 'Enrollment not found' }, { status: 404 });
    }

    // Must belong to caller
    if (enrollment.student_id !== user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Stripe-billed subscriptions renew THEMSELVES.
    if ((enrollment as any).billing_provider === 'stripe') {
      return NextResponse.json(
        {
          error: 'This subscription renews automatically — no action needed.',
          auto_renewing: true,
          billing_provider: 'stripe',
        },
        { status: 409 }
      );
    }
    // A crash course is paid once (migration 285). There is nothing to renew,
    // ever — refusing here is what keeps that promise.
    if ((enrollment as any).billing_provider === 'one_time') {
      return NextResponse.json(
        {
          error: 'This course was a one-time payment. There is nothing to renew.',
          billing_provider: 'one_time',
        },
        { status: 409 }
      );
    }
    // A month bought with credits never renews; subscribing is how to stay.
    if ((enrollment as any).billing_provider === 'credits') {
      return NextResponse.json(
        {
          error: 'This was a one-month purchase. Subscribe from the class page to keep your place.',
          billing_provider: 'credits',
          subscribe_url: `/student/explore/${(enrollment as any).group_id}`,
        },
        { status: 409 }
      );
    }

    // Anything else subscribes again through Stripe. A cancelled place starts
    // from the class page; a place still held has its button on the
    // subscriptions page.
    const path = enrollment.status === 'CANCELLED'
      ? `/student/explore/${enrollment.group_id}`
      : '/student/subscriptions';

    return NextResponse.redirect(new URL(path, req.url), 302);

  } catch (err) {
    console.error('[GET /api/subscriptions/[enrollmentId]/renew]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
