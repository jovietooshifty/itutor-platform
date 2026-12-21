// /api/tutor/coupons — the tutor's Coupons & promotions section (new UI).
//
// GET   the tutor's discountable classes, their commission rate (the real
//       per-tutor / global override, so the payout preview matches what they
//       are paid), and every coupon, scholarship and class promotion.
// POST  create one:
//   { type: 'coupon', groupId, newPrice, durationMonths?, expiresAt?, maxUses? }
//   { type: 'scholarship', groupId, studentId, newPrice, durationMonths? }
//   { type: 'promotion', groupId, discountPercent, expiresAt, durationMonths? }
//   durationMonths: null = every payment, 1 = first payment only, N = first N.
//   Ignored (stored NULL) for a one-time class, which has one payment.
//
// All writes use the service client after proving ownership of the class.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { resolveGroupActor, auditAdminOverride } from '@/lib/auth/groupAccess';
import { getEffectiveCommissionRate } from '@/lib/utils/commissionCalculator';
import {
  MIN_PAID_PRICE_TTD,
  basePriceOf,
  discountPercentFor,
  isOneTime,
  isPromotionLive,
  round2,
  ttd,
} from '@/lib/promotions/pricing';
import { generateCouponCode } from '@/lib/promotions/codes';
import { PAYING_STATUSES, loadTutorClasses } from '@/lib/promotions/tutorCoupons';
import { notifyScholarshipGranted } from '@/lib/promotions/notifyScholarship';

export const dynamic = 'force-dynamic';

const MANAGED_KINDS = ['coupon', 'scholarship', 'time-limited', 'open-ended', 'early-bird'];
const COLS =
  'id, group_id, kind, discount, student_cap, duration_days, user_id, expires_at, redeemed_at, price_duration_months, created_at, active, new_price_ttd, code, max_uses, use_count';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DURATION_MONTHS = 24;

async function currentUser() {
  const supabase = await getServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user;
}

export async function GET() {
  try {
    const user = await currentUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const admin = getServiceClient();

    const classes = await loadTutorClasses(admin, user.id);
    const commissionRate = await getEffectiveCommissionRate(admin, user.id, 100);

    const { data: rows, error } = await admin
      .from('group_promotions')
      .select(COLS)
      .eq('tutor_id', user.id)
      .in('kind', MANAGED_KINDS)
      .order('created_at', { ascending: false })
      .limit(300);
    if (error) {
      // Migration 300 not applied: the section loads, empty, and says why.
      console.error('[GET /api/tutor/coupons] read failed (is migration 300 applied?):', error);
      return NextResponse.json({ classes, commission_rate: commissionRate, items: [], schema_missing: true });
    }

    const studentIds = Array.from(new Set((rows ?? []).map((r: any) => r.user_id).filter(Boolean)));
    const { data: people } = studentIds.length
      ? await admin.from('profiles').select('id, full_name, display_name').in('id', studentIds)
      : { data: [] as any[] };
    const nameOf = new Map((people ?? []).map((p: any) => [p.id, p.display_name || p.full_name || 'Student']));

    // Class names include archived classes a row may still point at.
    const groupIds = Array.from(new Set((rows ?? []).map((r: any) => r.group_id)));
    const { data: groups } = groupIds.length
      ? await admin.from('groups').select('id, name').in('id', groupIds)
      : { data: [] as any[] };
    const classNameOf = new Map((groups ?? []).map((g: any) => [g.id, g.name || 'Class']));

    const now = new Date();
    const items = (rows ?? []).map((r: any) => ({
      id: r.id,
      kind: r.kind,
      group_id: r.group_id,
      class_name: classNameOf.get(r.group_id) ?? 'Class',
      code: r.code ?? null,
      new_price_ttd: r.new_price_ttd === null ? null : Number(r.new_price_ttd),
      discount: r.discount,
      price_duration_months: r.price_duration_months ?? null,
      expires_at: r.expires_at ?? null,
      duration_days: r.duration_days ?? null,
      student_cap: r.student_cap ?? null,
      max_uses: r.max_uses ?? null,
      use_count: r.use_count ?? 0,
      active: r.active,
      live: r.active && isPromotionLive({ ...r, redeemed_at: null }, now),
      redeemed_at: r.redeemed_at ?? null,
      created_at: r.created_at,
      student: r.user_id ? { id: r.user_id, name: nameOf.get(r.user_id) ?? 'Student' } : null,
    }));

    return NextResponse.json({ classes, commission_rate: commissionRate, items });
  } catch (err) {
    console.error('[GET /api/tutor/coupons]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

type Body = {
  type?: string;
  groupId?: string;
  studentId?: string;
  newPrice?: number | string;
  discountPercent?: number | string;
  durationMonths?: number | string | null;
  expiresAt?: string | null;
  maxUses?: number | string | null;
  /** Given from Messages: the student's notice links to this chat. */
  conversationId?: string | null;
};

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** The chat id, only when it really is between this tutor and this student. */
async function chatWith(admin: ReturnType<typeof getServiceClient>, id: unknown, tutorId: string, studentId: string) {
  if (typeof id !== 'string' || !UUID_RE.test(id)) return null;
  const { data } = await admin.from('conversations').select('participant_1_id, participant_2_id').eq('id', id).maybeSingle();
  const c = data as { participant_1_id: string; participant_2_id: string } | null;
  if (!c) return null;
  const pair = [c.participant_1_id, c.participant_2_id];
  return pair.includes(tutorId) && pair.includes(studentId) ? id : null;
}

export async function POST(req: NextRequest) {
  try {
    const user = await currentUser();
    if (!user) return bad('Unauthorized', 401);
    const body = (await req.json().catch(() => ({}))) as Body;
    const type = body.type;
    if (type !== 'coupon' && type !== 'scholarship' && type !== 'promotion') return bad('Choose what to create.');
    if (!body.groupId || !UUID_RE.test(body.groupId)) return bad('Choose a class.');

    const admin = getServiceClient();
    const actor = await resolveGroupActor({ groupId: body.groupId, userId: user.id, email: user.email });
    if (actor.notFound) return bad('Class not found', 404);
    if (!actor.authorized) return bad('Forbidden', 403);
    if (actor.group.archived_at) return bad('That class is archived.');

    let group: any = null;
    for (const cols of ['id, name, tutor_id, pricing_model, price_monthly, price_per_course', 'id, name, tutor_id, pricing_model, price_monthly']) {
      const { data, error } = await admin.from('groups').select(cols).eq('id', body.groupId).maybeSingle();
      if (!error) {
        group = data;
        break;
      }
    }
    if (!group) return bad('Class not found', 404);
    const oneTime = isOneTime(group);
    const basePrice = basePriceOf(group);
    if (!(basePrice > 0) || !(group.pricing_model === 'MONTHLY' || oneTime)) {
      return bad('This class is free, so there is nothing to discount.');
    }

    // ── how many payments the discount covers ──
    let durationMonths: number | null = null;
    if (!oneTime && body.durationMonths !== null && body.durationMonths !== undefined && body.durationMonths !== '') {
      const n = Number(body.durationMonths);
      if (!Number.isInteger(n) || n < 1 || n > MAX_DURATION_MONTHS) {
        return bad(`Choose between 1 and ${MAX_DURATION_MONTHS} payments, or every payment.`);
      }
      durationMonths = n;
    }

    // ── an optional (promotion: required) end date ──
    let expiresAt: string | null = null;
    if (body.expiresAt) {
      const d = new Date(body.expiresAt);
      if (Number.isNaN(d.getTime())) return bad('That end date is not valid.');
      if (d <= new Date()) return bad('The end date must be in the future.');
      expiresAt = d.toISOString();
    }

    const tutorId = group.tutor_id as string;
    let insert: Record<string, unknown>;
    let price: number;

    if (type === 'promotion') {
      const pct = Number(body.discountPercent);
      if (!Number.isInteger(pct) || pct < 1 || pct > 90) return bad('Choose a discount between 1% and 90%.');
      if (!expiresAt) return bad('Choose when the promotion ends.');
      price = round2(basePrice * (1 - pct / 100));
      if (price < MIN_PAID_PRICE_TTD) return bad(`The price after the discount must be at least ${ttd(MIN_PAID_PRICE_TTD)}.`);
      insert = {
        kind: 'time-limited',
        discount: pct,
        expires_at: expiresAt,
        price_duration_months: durationMonths,
      };
    } else {
      price = round2(Number(body.newPrice));
      if (!Number.isFinite(price) || price < 0) return bad('Enter the new price.');
      if (price >= basePrice) return bad(`The new price must be lower than ${ttd(basePrice)}.`);
      const free = price === 0;
      if (free && type === 'coupon') {
        return bad('A coupon cannot make the class free. To give one student a free place, use a scholarship.');
      }
      if (!free && price < MIN_PAID_PRICE_TTD) {
        return bad(`The new price must be at least ${ttd(MIN_PAID_PRICE_TTD)}${type === 'scholarship' ? ', or free' : ''}.`);
      }
      // A free first month followed by paid months needs a card the family
      // never entered (no Stripe charge happens). Free means every payment.
      if (free && durationMonths !== null) {
        return bad('A free scholarship covers every payment. To make only the first months cheaper, set a price above TT$0.');
      }
      insert = {
        kind: type,
        new_price_ttd: price,
        discount: discountPercentFor(basePrice, price),
        price_duration_months: durationMonths,
        price_monthly_snapshot: basePrice,
      };

      if (type === 'coupon') {
        let maxUses: number | null = null;
        if (body.maxUses !== null && body.maxUses !== undefined && body.maxUses !== '') {
          const n = Number(body.maxUses);
          if (!Number.isInteger(n) || n < 1 || n > 10000) return bad('Max uses must be a whole number from 1 to 10,000.');
          maxUses = n;
        }
        insert.code = await generateCouponCode(admin);
        insert.max_uses = maxUses;
        insert.expires_at = expiresAt;
      } else {
        // ── scholarship: one student the tutor knows ──
        const studentId = body.studentId;
        if (!studentId || !UUID_RE.test(studentId)) return bad('Choose a student.');
        const { data: tutorGroups } = await admin.from('groups').select('id').eq('tutor_id', tutorId).limit(500);
        const { data: knows } = await admin
          .from('group_members')
          .select('id')
          .eq('user_id', studentId)
          .in('group_id', ((tutorGroups ?? []) as Array<{ id: string }>).map((g) => g.id).concat(group.id))
          .in('status', ['approved', 'pending'])
          .limit(1);
        if (!knows || knows.length === 0) return bad('That student is not in any of your classes.', 403);

        // DECISION: a scholarship applies at the student's NEXT checkout. A
        // student already paying for this class keeps their current
        // subscription price, so rather than tell the tutor it applied when it
        // did not, the request is refused with the reason.
        const { data: paying } = await admin
          .from('group_enrollments')
          .select('id')
          .eq('student_id', studentId)
          .eq('group_id', group.id)
          .eq('enrollment_type', 'SUBSCRIPTION')
          .in('status', PAYING_STATUSES)
          .limit(1);
        if (paying && paying.length > 0) {
          return bad(
            'This student already pays for this class. A scholarship applies when a student joins, so it cannot change a subscription that is already running.',
            409
          );
        }
        insert.user_id = studentId;
      }
    }

    const { data: created, error } = await admin
      .from('group_promotions')
      .insert({ group_id: group.id, tutor_id: tutorId, active: true, ...insert })
      .select('id, code')
      .single();
    if (error || !created) {
      console.error('[POST /api/tutor/coupons] insert failed (is migration 300 applied?):', error);
      return bad('Could not save it. Please try again.', 500);
    }

    // One live scholarship per student per class: the new one replaces any
    // earlier unspent one, so there is never a question of which applies.
    if (type === 'scholarship') {
      await admin
        .from('group_promotions')
        .update({ active: false })
        .eq('group_id', group.id)
        .eq('kind', 'scholarship')
        .eq('user_id', body.studentId!)
        .eq('active', true)
        .neq('id', created.id);

      const { data: tutor } = await admin.from('profiles').select('full_name, display_name').eq('id', tutorId).maybeSingle();
      await notifyScholarshipGranted(admin, {
        studentId: body.studentId!,
        groupId: group.id,
        className: group.name || 'your class',
        tutorName: (tutor as any)?.display_name || (tutor as any)?.full_name || 'Your tutor',
        price,
        basePrice,
        durationMonths,
        oneTime,
        conversationId: await chatWith(admin, body.conversationId, tutorId, body.studentId!),
      });
    }

    await auditAdminOverride(actor, `promotion.create.${type}`, { promotionId: created.id });

    return NextResponse.json({ id: created.id, code: created.code ?? null }, { status: 201 });
  } catch (err) {
    console.error('[POST /api/tutor/coupons]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
