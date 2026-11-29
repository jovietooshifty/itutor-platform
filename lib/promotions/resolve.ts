// Which discount a family gets for a class — ONE answer, used by checkout
// (lib/payments/groupSubscriptionCheckout) and by the price quote the class
// page shows (/api/groups/[groupId]/price-quote), so the price a family is
// shown is the price they are charged.
//
// PRECEDENCE (decided for the founder to confirm):
//   Every discount that applies is priced, and the LOWEST price wins — the
//   family always gets the best deal available to them. Ties go to the one
//   covering more payments (every payment > first N > first only), then to a
//   personal discount (scholarship / campaign coupon), then a code coupon, then
//   a class-wide promotion, then the id for determinism.
//   Before this, a personal coupon always beat a class promotion even when the
//   class promotion was cheaper; that only ever made the family pay more.
//
// A CODE COUPON APPLIES ONLY WHEN ITS CODE IS SUPPLIED. It is never in the
// automatic candidates, and coupon rows are not readable by clients (RLS,
// migration 300). Server-only: uses the service client.

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AUTO_KINDS,
  PERSONAL_KINDS,
  discountPercentFor,
  isPromotionLive,
  promotionPrice,
  type PromotionRow,
} from '@/lib/promotions/pricing';

export const COUPON_CODE_PATTERN = /^[A-Z0-9-]{4,24}$/;
export const normaliseCouponCode = (raw: string | null | undefined) => String(raw ?? '').trim().toUpperCase();

export type CouponStatus =
  | 'applied'
  | 'not_better'
  | 'not_found'
  | 'wrong_class'
  | 'expired'
  | 'inactive'
  | 'max_reached'
  | 'already_used';

export const COUPON_MESSAGES: Record<Exclude<CouponStatus, 'applied'>, string> = {
  not_better: 'You already have a better price for this class, so the coupon is not needed.',
  not_found: 'We could not find that coupon.',
  wrong_class: 'That coupon is for a different class.',
  expired: 'That coupon has expired.',
  inactive: 'That coupon has been turned off by the tutor.',
  max_reached: 'That coupon has been used the maximum number of times.',
  already_used: 'You have already used that coupon.',
};

export interface ResolvedPromotion {
  promo: PromotionRow;
  price: number;
  discountPercent: number;
  /** NULL = every payment. */
  durationMonths: number | null;
  source: 'coupon' | 'scholarship' | 'personal' | 'promotion';
}

export interface Resolution {
  best: ResolvedPromotion | null;
  coupon: { code: string; status: CouponStatus; promotionId: string | null } | null;
}

const BASE_COLS = 'id, group_id, kind, discount, student_cap, duration_days, user_id, expires_at, price_duration_months, created_at, active, redeemed_at';
const NEW_COLS = 'new_price_ttd, code, max_uses, use_count';

const isSchemaMismatch = (e: any) =>
  ['42703', 'PGRST204', 'PGRST200'].includes(String(e?.code)) || /column|schema cache/i.test(String(e?.message ?? ''));

const sourceOf = (p: PromotionRow): ResolvedPromotion['source'] =>
  p.kind === 'coupon' ? 'coupon' : p.kind === 'scholarship' ? 'scholarship' : p.kind === 'personal-coupon' ? 'personal' : 'promotion';

/** Lower ranks win ties. */
const SOURCE_RANK: Record<ResolvedPromotion['source'], number> = { scholarship: 0, personal: 0, coupon: 1, promotion: 2 };
/** Every payment (null) covers the most. */
const coverage = (m: number | null) => (m === null ? Number.POSITIVE_INFINITY : m);

export async function resolvePromotion(params: {
  admin: SupabaseClient;
  groupId: string;
  /** Null for a signed-out visitor: class-wide promotions and a supplied coupon only. */
  studentId: string | null;
  basePrice: number;
  couponCode?: string | null;
  /** A held checkout being retried does not count against its own early-bird place. */
  excludeEnrollmentId?: string | null;
  now?: Date;
}): Promise<Resolution> {
  const { admin, groupId, studentId, basePrice } = params;
  const now = params.now ?? new Date();
  if (!(basePrice > 0)) return { best: null, coupon: null };

  // ── automatic candidates ──
  let rows: PromotionRow[] = [];
  for (const cols of [`${BASE_COLS}, ${NEW_COLS}`, BASE_COLS]) {
    let q = admin
      .from('group_promotions')
      .select(cols)
      .eq('group_id', groupId)
      .eq('active', true)
      .in('kind', AUTO_KINDS as string[])
      .is('redeemed_at', null)
      .order('created_at', { ascending: false })
      .limit(25);
    q = studentId ? q.or(`user_id.is.null,user_id.eq.${studentId}`) : q.is('user_id', null);
    const { data, error } = await q;
    if (!error) {
      rows = (data ?? []) as unknown as PromotionRow[];
      break;
    }
    if (!isSchemaMismatch(error)) {
      console.error('[promotions/resolve] promotion read failed:', error);
      break;
    }
  }

  const candidates: PromotionRow[] = [];
  for (const p of rows) {
    if (!isPromotionLive(p, now)) continue;
    // A personal row belongs to exactly one student (the admin client is not RLS-scoped).
    if (PERSONAL_KINDS.includes(p.kind) && p.user_id !== studentId) continue;
    if (p.kind === 'early-bird' && p.student_cap) {
      let used = admin
        .from('group_enrollments')
        .select('id', { count: 'exact', head: true })
        .eq('group_id', groupId)
        .eq('promotion_id', p.id)
        .neq('status', 'ACTIVATION_FAILED');
      if (params.excludeEnrollmentId) used = used.neq('id', params.excludeEnrollmentId);
      const { count } = await used;
      if ((count ?? 0) >= p.student_cap) continue;
    }
    candidates.push(p);
  }

  // ── the code coupon, only when supplied ──
  let coupon: Resolution['coupon'] = null;
  const code = normaliseCouponCode(params.couponCode);
  if (code) {
    coupon = { code, status: 'not_found', promotionId: null };
    if (COUPON_CODE_PATTERN.test(code)) {
      const { data, error } = await admin
        .from('group_promotions')
        .select(`${BASE_COLS}, ${NEW_COLS}`)
        .eq('code', code)
        .eq('kind', 'coupon')
        .maybeSingle();
      const row = (error ? null : data) as unknown as PromotionRow | null;
      if (row) {
        coupon.promotionId = row.id;
        if (row.group_id !== groupId) coupon.status = 'wrong_class';
        else if (row.active === false) coupon.status = 'inactive';
        else if (row.expires_at && new Date(row.expires_at) <= now) coupon.status = 'expired';
        else {
          const status = await couponAvailability(admin, row, studentId, now);
          if (status === 'ok') {
            candidates.push(row);
            coupon.status = 'not_better'; // upgraded below if it wins
          } else {
            coupon.status = status;
          }
        }
      }
    }
  }

  // ── price every candidate; the cheapest wins ──
  const priced: ResolvedPromotion[] = candidates
    .map((p) => {
      const price = promotionPrice(p, basePrice);
      return {
        promo: p,
        price,
        discountPercent: discountPercentFor(basePrice, price),
        durationMonths: p.price_duration_months ?? null,
        source: sourceOf(p),
      };
    })
    .filter((c) => c.price < basePrice);

  priced.sort((a, b) => {
    if (a.price !== b.price) return a.price - b.price;
    const cov = coverage(b.durationMonths) - coverage(a.durationMonths);
    if (cov !== 0 && Number.isFinite(cov)) return cov;
    if (a.durationMonths === null && b.durationMonths !== null) return -1;
    if (b.durationMonths === null && a.durationMonths !== null) return 1;
    if (SOURCE_RANK[a.source] !== SOURCE_RANK[b.source]) return SOURCE_RANK[a.source] - SOURCE_RANK[b.source];
    return String(a.promo.id).localeCompare(String(b.promo.id));
  });

  const best = priced[0] ?? null;
  if (coupon && best && best.promo.kind === 'coupon') coupon.status = 'applied';
  // A valid coupon that does not lower the price at all (class price now
  // at or below the coupon price) is reported as not better.
  return { best, coupon };
}

/**
 * Can this student use this coupon now? Counts paid uses plus live
 * reservations by OTHER students. Read-only; checkout then reserves.
 */
async function couponAvailability(
  admin: SupabaseClient,
  row: PromotionRow,
  studentId: string | null,
  now: Date
): Promise<'ok' | 'max_reached' | 'already_used'> {
  try {
    if (studentId) {
      const { data: mine } = await admin
        .from('group_promotion_redemptions')
        .select('status')
        .eq('promotion_id', row.id)
        .eq('student_id', studentId)
        .maybeSingle();
      if ((mine as { status?: string } | null)?.status === 'redeemed') return 'already_used';
    }
    if (row.max_uses) {
      let q = admin
        .from('group_promotion_redemptions')
        .select('id', { count: 'exact', head: true })
        .eq('promotion_id', row.id)
        .eq('status', 'reserved')
        .gt('reserved_until', now.toISOString());
      if (studentId) q = q.neq('student_id', studentId);
      const { count } = await q;
      if ((row.use_count ?? 0) + (count ?? 0) >= row.max_uses) return 'max_reached';
    }
  } catch (e) {
    console.warn('[promotions/resolve] coupon availability check failed:', e);
  }
  return 'ok';
}

/**
 * Hold one use of a code coupon for a checkout (migration 300). Returns the
 * refusal reason, or null when held. A missing RPC (migration not applied)
 * refuses rather than letting a capped coupon oversell.
 */
export async function reserveCoupon(
  admin: SupabaseClient,
  promotionId: string,
  studentId: string,
  until: string
): Promise<CouponStatus | null> {
  const { data, error } = await admin.rpc('reserve_group_promotion', {
    p_promotion_id: promotionId,
    p_student_id: studentId,
    p_until: until,
  });
  if (error) {
    console.error('[promotions/resolve] reserve_group_promotion failed (is migration 300 applied?):', error);
    return 'not_found';
  }
  const res = data as { ok: boolean; reason?: string } | null;
  if (res?.ok) return null;
  const reason = res?.reason;
  if (reason === 'max_reached' || reason === 'already_used' || reason === 'expired' || reason === 'inactive') return reason;
  return 'not_found';
}

/**
 * A payment that used `promotionId` succeeded: count the coupon use, or mark a
 * personal discount spent. Idempotent and never throws — a bookkeeping miss
 * must not fail the activation it follows.
 */
export async function redeemPromotion(
  admin: SupabaseClient,
  params: { promotionId: string; studentId: string; subscriptionPaymentId?: string | null }
): Promise<void> {
  try {
    const { error } = await admin.rpc('redeem_group_promotion', {
      p_promotion_id: params.promotionId,
      p_student_id: params.studentId,
      p_subscription_payment_id: params.subscriptionPaymentId ?? null,
    });
    if (!error) return;
    console.error('[promotions/resolve] redeem_group_promotion failed:', error);
    // Without the RPC (migration 300 not applied), still stop a personal
    // discount being reused — the one thing migration 231 already supports.
    await admin
      .from('group_promotions')
      .update({ redeemed_at: new Date().toISOString() })
      .eq('id', params.promotionId)
      .in('kind', PERSONAL_KINDS as string[])
      .is('redeemed_at', null);
  } catch (e) {
    console.error('[promotions/resolve] redeem threw:', e);
  }
}
