// GET /api/messages/offer-card?group=<uuid>&coupon=CODE&student=<uuid>
//
// What a class card in a chat shows (Figma iTutor Messages S18-1 "Lesson
// invite", and the "TT$20 OFF THIS CLASS" shared card). Shared cards NEVER lock
// a price: every open reads the live class and runs the SAME resolver checkout
// uses (lib/promotions/resolve), so a card sent last month shows today's price,
// places and whether its coupon still works.
//
//   student viewer   + their own scholarship / campaign coupon
//   class's tutor    may pass ?student= to see what THAT student would pay
//                    (a scholarship sent in their chat)
//   anyone else      class-wide promotions + the supplied coupon
//
// Signed-in only: cards live inside private chats. Read-only, nothing reserved.
//
// `membership` (student viewer, or the tutor's ?student=): 'member' once they
// are in the class, 'pending' while a place or a parent's approval is waiting,
// else null. The card shows Claimed / Waiting instead of the Claim button.
// `member_since` is when that membership began, so the card can tell a
// student who joined through the offer (Claimed) from one who was already in
// the class when it was sent (Liam, 6 Dec 2026: an invite to an enrolled
// student read "Claimed" on the teacher's side).

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { basePriceOf, isOneTime } from '@/lib/promotions/pricing';
import { COUPON_MESSAGES, resolvePromotion } from '@/lib/promotions/resolve';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const groupId = url.searchParams.get('group') ?? '';
    const coupon = url.searchParams.get('coupon');
    const forStudent = url.searchParams.get('student');
    if (!UUID_RE.test(groupId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const supabase = await getServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const admin = getServiceClient();

    let group: any = null;
    for (const cols of [
      'id, name, subject, tutor_id, status, archived_at, max_students, pricing_model, price_monthly, price_per_course, tutor:profiles!groups_tutor_id_fkey(full_name, display_name, avatar_url)',
      'id, name, subject, tutor_id, status, archived_at, max_students, pricing_model, price_monthly, tutor:profiles!groups_tutor_id_fkey(full_name, display_name, avatar_url)',
    ]) {
      const { data, error } = await admin.from('groups').select(cols).eq('id', groupId).maybeSingle();
      if (!error) {
        group = data;
        break;
      }
    }
    if (!group) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const isTutor = group.tutor_id === user.id;
    let studentId: string | null = null;
    if (isTutor) {
      studentId = forStudent && UUID_RE.test(forStudent) ? forStudent : null;
    } else {
      const { data: me } = await admin.from('profiles').select('role').eq('id', user.id).maybeSingle();
      if ((me as { role?: string } | null)?.role === 'student') studentId = user.id;
    }

    const { count: taken } = await admin
      .from('group_members')
      .select('id', { count: 'exact', head: true })
      .eq('group_id', groupId)
      .in('status', ['approved', 'active']);

    let membership: 'member' | 'pending' | null = null;
    let memberSince: string | null = null;
    if (studentId) {
      const { data: rows } = await admin
        .from('group_members')
        .select('status, joined_at')
        .eq('group_id', groupId)
        .eq('user_id', studentId)
        .limit(5);
      const list = (rows ?? []) as Array<{ status: string | null; joined_at: string | null }>;
      const live = list.filter((r) => ['approved', 'active'].includes((r.status ?? '').toLowerCase()));
      if (live.length > 0) {
        membership = 'member';
        memberSince =
          live
            .map((r) => r.joined_at)
            .filter((t): t is string => Boolean(t))
            .sort()[0] ?? null;
      } else if (list.some((r) => ['pending', 'pending_payment'].includes((r.status ?? '').toLowerCase()))) {
        membership = 'pending';
      }
    }

    const basePrice = basePriceOf(group);
    const { best, coupon: couponResult } = await resolvePromotion({
      admin,
      groupId,
      studentId,
      basePrice,
      couponCode: coupon,
    });

    const max = Number(group.max_students) || 0;
    const tutor = group.tutor as { full_name?: string; display_name?: string; avatar_url?: string } | null;
    return NextResponse.json({
      id: group.id,
      name: group.name,
      subject: group.subject ?? null,
      tutor: tutor ? { name: tutor.display_name || tutor.full_name || 'Teacher', avatar: tutor.avatar_url ?? null } : null,
      available: !group.archived_at && (group.status ?? 'active') !== 'archived',
      places_left: max > 0 ? Math.max(0, max - (taken ?? 0)) : null,
      base_price: basePrice,
      one_time: isOneTime(group),
      membership,
      member_since: memberSince,
      viewer_is_student: !isTutor && studentId === user.id,
      best: best
        ? {
            kind: best.promo.kind,
            source: best.source,
            price: best.price,
            discount_percent: best.discountPercent,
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
    console.error('[GET /api/messages/offer-card]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
