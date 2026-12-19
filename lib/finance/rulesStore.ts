// Payout rules: read and save. Server only.

import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_RULES, type PayoutRules } from './refunds';

type Admin = SupabaseClient<any, 'public', any>;

export async function loadRules(admin: Admin): Promise<PayoutRules> {
  const { data, error } = await admin
    .from('fin_payout_rules')
    .select('pay_by_days, discount_carrier, refund_after_payout')
    .eq('id', 1)
    .maybeSingle();
  // Before migration 316 is applied the table is missing: use the defaults.
  if (error || !data) return DEFAULT_RULES;
  return {
    payByDays: Number((data as any).pay_by_days ?? 14),
    discountCarrier: (data as any).discount_carrier === 'tutor' ? 'tutor' : 'itutor',
    refundAfterPayout: (data as any).refund_after_payout === 'absorb' ? 'absorb' : 'advance',
  };
}
