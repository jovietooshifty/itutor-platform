// PATCH /api/tutor/coupons/[id]  { active: false }
// Turn a coupon, scholarship or class promotion off. Soft: the row stays, so
// enrolments that used it keep their attribution. Turning off never changes
// what an already-running subscription is charged (its Stripe coupon was
// fixed at checkout); it stops the discount being applied to new checkouts.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { resolveGroupActor, auditAdminOverride } from '@/lib/auth/groupAccess';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };
const MANAGED_KINDS = ['coupon', 'scholarship', 'time-limited', 'open-ended', 'early-bird'];

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const supabase = await getServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = (await req.json().catch(() => ({}))) as { active?: boolean };
    if (body.active !== false) {
      return NextResponse.json({ error: 'Only turning off is supported.' }, { status: 400 });
    }

    const admin = getServiceClient();
    const { data: row } = await admin
      .from('group_promotions')
      .select('id, group_id, kind')
      .eq('id', id)
      .maybeSingle();
    if (!row || !MANAGED_KINDS.includes((row as any).kind)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const actor = await resolveGroupActor({ groupId: (row as any).group_id, userId: user.id, email: user.email });
    if (!actor.authorized) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const { error } = await admin.from('group_promotions').update({ active: false }).eq('id', id);
    if (error) throw error;

    await auditAdminOverride(actor, 'promotion.deactivate', { promotionId: id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[PATCH /api/tutor/coupons/[id]]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
