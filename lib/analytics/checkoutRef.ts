// Record which attribution link the payer last followed, on the payment row,
// at checkout (Marketing Admin Account Spec, "Attribution links").
//
// The paid-join trigger (migration 311) credits a join to:
//   1. this checkout link, if it is an active link followed within 90 days;
//   2. otherwise the student's signup link;
//   3. otherwise nobody.
// The source is fixed when the payment succeeds, so later clicks cannot move it.
//
// Read from the itutor_last cookie (httpOnly, written by middleware and /r/),
// never from the request body. For a parent paying for a child this is the
// parent's browser, which is the right one: the parent followed the link.
//
// Stamped with a separate UPDATE after the row is created, not in the insert,
// so checkout keeps working on a database without migration 311. Never throws.

import type { SupabaseClient } from '@supabase/supabase-js';
import { getRequestAttribution } from '@/lib/analytics/track';
import { LINK_CODE_PATTERN } from '@/lib/analytics/campaignLinks';

/** Same window as the attribution cookies (ATTR_MAX_AGE). */
const CHECKOUT_REF_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

export async function stampCheckoutRef(
  admin: SupabaseClient,
  subscriptionPaymentId: string | null | undefined
): Promise<void> {
  if (!subscriptionPaymentId) return;
  try {
    const { last } = await getRequestAttribution();
    const code = last?.ref?.trim().toLowerCase();
    if (!code || !LINK_CODE_PATTERN.test(code)) return;
    const at = last?.at ? Date.parse(last.at) : NaN;
    if (Number.isFinite(at) && Date.now() - at > CHECKOUT_REF_WINDOW_MS) return;

    const { data: link } = await admin
      .from('campaign_codes')
      .select('code, active')
      .eq('code', code)
      .maybeSingle();
    if (!link || link.active === false) return;

    const { error } = await admin
      .from('subscription_payments')
      .update({ checkout_ref: link.code, checkout_ref_at: last?.at ?? new Date().toISOString() })
      .eq('id', subscriptionPaymentId)
      .is('checkout_ref', null);
    // A missing column (migration 311 not applied) is expected; anything else is worth a line.
    if (error && error.code !== 'PGRST204' && error.code !== '42703') {
      console.error('[checkoutRef] stamp failed:', error.message);
    }
  } catch (err) {
    console.error('[checkoutRef] failed:', err);
  }
}
