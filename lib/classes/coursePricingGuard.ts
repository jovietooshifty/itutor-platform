// Server-side rules for changing a class's pricing where crash courses
// (pricing_model 'ONE_TIME', migration 285) are involved. Shared by the two
// routes that write pricing: PATCH /api/classes/[id]/settings and
// PATCH /api/groups/[groupId].
//
//   * A crash course's price can be edited until the first student pays.
//     After that it is locked: families were quoted, and paid, that price.
//   * A crash course cannot be switched to another model once someone has
//     paid for it.
//   * A class with live enrolments (monthly subscribers, secured spots, credit
//     months) cannot become a crash course: those families are on recurring
//     terms a one-time fee does not describe.
//   * A crash course always has a price above zero and an end date.
//
// A class that is not, and is not becoming, a crash course is untouched — the
// incoming pricing fields are passed straight back.

import type { SupabaseClient } from '@supabase/supabase-js';

export type PricingInput = {
  pricing_model?: string | null;
  price_monthly?: number | null;
  price_per_course?: number | null;
  price_per_session?: number | null;
};

export type PricingGuardResult =
  | { ok: true; updates: Record<string, unknown> }
  | { ok: false; status: number; body: Record<string, unknown> };

/** Has anyone paid (and not been refunded) for this crash course? */
export async function hasPaidCourseFee(admin: SupabaseClient, groupId: string): Promise<boolean> {
  const { count, error } = await admin
    .from('subscription_payments')
    .select('id', { count: 'exact', head: true })
    .eq('group_id', groupId)
    .eq('type', 'course_fee')
    .eq('status', 'PAID');
  // A failed read locks rather than unlocks: re-pricing a paid course is the
  // mistake this guards against, and a retry costs the tutor nothing.
  if (error) return true;
  return (count ?? 0) > 0;
}

const refuse = (status: number, error: string, reason: string): PricingGuardResult => ({
  ok: false,
  status,
  body: { ok: false, error, message: error, reason },
});

export async function guardPricingChange(
  admin: SupabaseClient,
  groupId: string,
  input: PricingInput
): Promise<PricingGuardResult> {
  const passthrough: Record<string, unknown> = {};
  for (const k of ['pricing_model', 'price_monthly', 'price_per_course', 'price_per_session'] as const) {
    if (input[k] !== undefined) passthrough[k] = input[k];
  }
  if (Object.keys(passthrough).length === 0) return { ok: true, updates: {} };

  const { data: current } = await admin
    .from('groups')
    .select('pricing_model, price_per_course, end_date')
    .eq('id', groupId)
    .maybeSingle();
  const currentModel = (current as any)?.pricing_model ?? null;
  const wasCourse = currentModel === 'ONE_TIME';
  const nextModel = input.pricing_model ?? currentModel;
  const becomesCourse = nextModel === 'ONE_TIME';

  if (!wasCourse && !becomesCourse) return { ok: true, updates: passthrough };

  // ── Already a crash course ────────────────────────────────────────────
  if (wasCourse) {
    const nextPrice =
      input.price_per_course !== undefined ? Number(input.price_per_course ?? 0) : Number((current as any)?.price_per_course ?? 0);
    const priceChanges =
      input.price_per_course !== undefined &&
      Math.round(nextPrice * 100) !== Math.round(Number((current as any)?.price_per_course ?? 0) * 100);
    const modelChanges = !becomesCourse;

    if ((priceChanges || modelChanges) && (await hasPaidCourseFee(admin, groupId))) {
      return refuse(
        409,
        modelChanges
          ? 'A student has already paid for this crash course, so it can’t be changed to another kind of class.'
          : 'A student has already paid for this crash course, so its price is locked.',
        'course_price_locked'
      );
    }
    if (modelChanges) return { ok: true, updates: passthrough };
    if (!(nextPrice > 0)) return refuse(400, 'A crash course needs a price above TT$0.', 'course_price_required');
    if (nextPrice > 100_000) return refuse(400, 'That course price is too high.', 'course_price_too_high');

    // Stays a crash course: only its own price is meaningful. A monthly or
    // per-session price sent alongside (old forms resend every field) is
    // dropped rather than written next to the course fee.
    const updates: Record<string, unknown> = { pricing_model: 'ONE_TIME' };
    if (input.price_per_course !== undefined) updates.price_per_course = Math.round(nextPrice * 100) / 100;
    return { ok: true, updates };
  }

  // ── Becoming a crash course ───────────────────────────────────────────
  const { count: live } = await admin
    .from('group_enrollments')
    .select('id', { count: 'exact', head: true })
    .eq('group_id', groupId)
    .in('status', ['SECURED', 'SECURED_PENDING_PAYMENT', 'ACTIVE', 'GRACE', 'SUSPENDED', 'PENDING_PAYMENT']);
  if ((live ?? 0) > 0) {
    return refuse(
      409,
      'This class has students on monthly terms, so it can’t become a crash course. Create a new class for the course instead.',
      'has_live_enrolments'
    );
  }
  const fee = Number(input.price_per_course ?? (current as any)?.price_per_course ?? 0);
  if (!(fee > 0)) return refuse(400, 'A crash course needs a price above TT$0.', 'course_price_required');
  if (fee > 100_000) return refuse(400, 'That course price is too high.', 'course_price_too_high');
  if (!(current as any)?.end_date) {
    return refuse(400, 'A crash course needs an end date. Set one before switching.', 'course_end_date_required');
  }
  return {
    ok: true,
    updates: { pricing_model: 'ONE_TIME', price_per_course: Math.round(fee * 100) / 100, price_monthly: null },
  };
}
