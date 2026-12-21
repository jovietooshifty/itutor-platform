// Coupon codes for class coupons (group_promotions.code, migration 300).
//
// Generated, never typed by the tutor: 8 characters from the credit-code
// alphabet (no 0/O/1/I), so a code read aloud or off a screenshot is typed
// right. Checked against every other code namespace — credit codes, referral
// codes and tracked campaign links — so /redeem/<code>, /r/<code> and
// ?coupon=<code> can never name two different things.

import { randomInt } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { BATCH_ALPHABET } from '@/lib/credits/codes';

const COUPON_CODE_LENGTH = 8;

function randomCode(): string {
  let out = '';
  for (let i = 0; i < COUPON_CODE_LENGTH; i++) out += BATCH_ALPHABET[randomInt(BATCH_ALPHABET.length)];
  return out;
}

async function taken(admin: SupabaseClient, code: string): Promise<boolean> {
  const [coupon, credit, referral, link] = await Promise.all([
    admin.from('group_promotions').select('id').eq('code', code).maybeSingle(),
    admin.from('credit_codes').select('id').eq('code', code).maybeSingle(),
    admin.from('referral_codes').select('user_id').eq('code', code.toLowerCase()).maybeSingle(),
    admin.from('campaign_codes').select('code').eq('code', code.toLowerCase()).maybeSingle(),
  ]);
  // A table that does not exist on this environment answers with an error and
  // no row — not a collision. The unique index on group_promotions.code is the
  // final guard either way.
  return Boolean(coupon.data || credit.data || referral.data || link.data);
}

/** A fresh code no other namespace uses. */
export async function generateCouponCode(admin: SupabaseClient): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = randomCode();
    if (!(await taken(admin, code))) return code;
  }
  throw new Error('Could not generate a unique coupon code');
}
