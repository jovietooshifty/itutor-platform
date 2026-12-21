// GET /api/groups/[groupId]/price-quote?coupon=CODE&childId=UUID
//
// The price a family will be charged for this class, worked out by the SAME
// resolver checkout uses (lib/promotions/resolve), so the class page and the
// card form cannot disagree.
//
//   signed out        class-wide promotions + the supplied coupon
//   student           + their own scholarship / campaign coupon
//   parent + childId  + the CHILD's scholarship — proved through
//                     parent_child_links. A parent's browser cannot read the
//                     child's personal row (RLS keys it on the child), which is
//                     why this is a server route.
//
// Read-only: nothing is reserved here; checkout reserves a coupon use.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { basePriceOf, isOneTime } from '@/lib/promotions/pricing';
import { COUPON_MESSAGES, resolvePromotion } from '@/lib/promotions/resolve';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ groupId: string }> };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { groupId } = await params;
    if (!UUID_RE.test(groupId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const url = new URL(req.url);
    const coupon = url.searchParams.get('coupon');
    const childId = url.searchParams.get('childId');

    const supabase = await getServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    const admin = getServiceClient();

    let studentId: string | null = user?.id ?? null;
    if (childId) {
      if (!user || !UUID_RE.test(childId)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      const { data: link } = await admin
        .from('parent_child_links')
        .select('child_id')
        .eq('parent_id', user.id)
        .eq('child_id', childId)
        .maybeSingle();
      if (!link) return NextResponse.json({ error: 'Not your child' }, { status: 403 });
      studentId = childId;
    }

    // price_per_course arrives with the crash-course work; tolerate its absence.
    let group: any = null;
    for (const cols of ['id, pricing_model, price_monthly, price_per_course', 'id, pricing_model, price_monthly']) {
      const { data, error } = await admin.from('groups').select(cols).eq('id', groupId).maybeSingle();
      if (!error) {
        group = data;
        break;
      }
    }
    if (!group) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const basePrice = basePriceOf(group);
    const { best, coupon: couponResult } = await resolvePromotion({
      admin,
      groupId,
      studentId,
      basePrice,
      couponCode: coupon,
    });

    return NextResponse.json({
      base_price: basePrice,
      pricing_model: group.pricing_model ?? null,
      one_time: isOneTime(group),
      best: best
        ? {
            promotion_id: best.promo.id,
            kind: best.promo.kind,
            source: best.source,
            price: best.price,
            discount_percent: best.discountPercent,
            // NULL = every payment. Meaningless for a one-time class.
            duration_months: isOneTime(group) ? null : best.durationMonths,
            expires_at: best.promo.expires_at ?? null,
          }
        : null,
      coupon: couponResult
        ? {
            code: couponResult.code,
            status: couponResult.status,
            message: couponResult.status === 'applied' ? null : COUPON_MESSAGES[couponResult.status],
          }
        : null,
    });
  } catch (err) {
    console.error('[GET price-quote]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
