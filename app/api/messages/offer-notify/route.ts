// POST /api/messages/offer-notify — a teacher just sent a coupon card to a
// student in Messages; tell the student (in-app + email) so they can claim it.
//
//   { conversationId, groupId, coupon }
//
// Checks: the caller is in the conversation and teaches the class; the other
// person is a student; the coupon belongs to this class and still works for
// that student (the same resolver checkout uses). Scholarships do not come
// here: they are announced when created (POST /api/tutor/coupons).

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { basePriceOf, isOneTime } from '@/lib/promotions/pricing';
import { resolvePromotion } from '@/lib/promotions/resolve';
import { notifyCouponInChat } from '@/lib/promotions/notifyOfferInChat';
import { UUID_RE } from '@/lib/messaging/safety';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const supabase = await getServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = (await req.json().catch(() => ({}))) as { conversationId?: string; groupId?: string; coupon?: string };
    const conversationId = String(body.conversationId ?? '');
    const groupId = String(body.groupId ?? '');
    const code = typeof body.coupon === 'string' ? body.coupon.trim().slice(0, 40) : '';
    if (!UUID_RE.test(conversationId) || !UUID_RE.test(groupId) || !code) {
      return NextResponse.json({ error: 'Missing details.' }, { status: 400 });
    }

    const admin = getServiceClient();
    const { data: conv } = await admin
      .from('conversations')
      .select('participant_1_id, participant_2_id')
      .eq('id', conversationId)
      .maybeSingle();
    const c = conv as { participant_1_id: string; participant_2_id: string } | null;
    if (!c || (c.participant_1_id !== user.id && c.participant_2_id !== user.id)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    const studentId = c.participant_1_id === user.id ? c.participant_2_id : c.participant_1_id;

    let group: any = null;
    for (const cols of [
      'id, name, tutor_id, pricing_model, price_monthly, price_per_course',
      'id, name, tutor_id, pricing_model, price_monthly',
    ]) {
      const { data, error } = await admin.from('groups').select(cols).eq('id', groupId).maybeSingle();
      if (!error) {
        group = data;
        break;
      }
    }
    if (!group || group.tutor_id !== user.id) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const [{ data: student }, { data: tutor }] = await Promise.all([
      admin.from('profiles').select('role').eq('id', studentId).maybeSingle(),
      admin.from('profiles').select('full_name, display_name').eq('id', user.id).maybeSingle(),
    ]);
    if ((student as { role?: string } | null)?.role !== 'student') return NextResponse.json({ notified: false });

    const basePrice = basePriceOf(group);
    const { best, coupon } = await resolvePromotion({ admin, groupId, studentId, basePrice, couponCode: code });
    if (!coupon || coupon.status !== 'applied' || !best) {
      return NextResponse.json({ notified: false, reason: coupon?.status ?? 'not_found' });
    }

    const result = await notifyCouponInChat(admin, {
      studentId,
      conversationId,
      groupId,
      className: group.name || 'your class',
      tutorName: (tutor as any)?.display_name || (tutor as any)?.full_name || 'Your tutor',
      code: coupon.code,
      price: best.price,
      basePrice,
      durationMonths: best.durationMonths ?? null,
      oneTime: isOneTime(group),
      expiresAt: best.promo.expires_at ?? null,
    });
    return NextResponse.json({ notified: result === 'sent', duplicate: result === 'duplicate' });
  } catch (err) {
    console.error('[POST /api/messages/offer-notify]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
