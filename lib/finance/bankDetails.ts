// Tutor bank details per payout currency. Server only.
//
// Tutors keep one bank account in tutor_payout_accounts (migrations 020, 147,
// 260). There are no USD-only fields, so:
//   TTD — needs an account number and a bank name;
//   USD — the same, AND the tutor has confirmed the account takes USD
//         (tutor_payout_accounts.payout_currency = 'USD', set by the tutor).
// Only the last 4 digits of an account number ever leave this file.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Currency } from './money';
import { bankLast4 } from './payouts';

type Admin = SupabaseClient<any, 'public', any>;

export type CurrencyBank = { last4: string | null; missing: string | null; bankName: string | null };
export type TutorBank = Record<Currency, CurrencyBank>;

export function bankFromAccount(a: {
  payout_account_identifier?: string | null;
  bank_name?: string | null;
  payout_currency?: string | null;
} | null | undefined): TutorBank {
  const last4 = bankLast4(a?.payout_account_identifier);
  const bankName = (a?.bank_name ?? '').trim() || null;
  const ttdMissing = !a ? 'no bank account on file' : !last4 ? 'account number' : !bankName ? 'bank name' : null;
  const usdMissing = ttdMissing ?? (a?.payout_currency === 'USD' ? null : 'the tutor has not confirmed their account takes USD');
  return {
    TTD: { last4: ttdMissing ? null : last4, missing: ttdMissing, bankName },
    USD: { last4: usdMissing ? null : last4, missing: usdMissing, bankName },
  };
}

export async function loadBankDetails(admin: Admin, tutorIds: string[]): Promise<Map<string, TutorBank>> {
  const out = new Map<string, TutorBank>();
  if (tutorIds.length === 0) return out;
  const rows: any[] = [];
  for (let i = 0; i < tutorIds.length; i += 200) {
    const { data, error } = await admin
      .from('tutor_payout_accounts')
      .select('tutor_id, payout_account_identifier, bank_name, payout_currency')
      .in('tutor_id', tutorIds.slice(i, i + 200));
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
  }
  const byTutor = new Map(rows.map((r) => [r.tutor_id, r]));
  for (const id of tutorIds) out.set(id, bankFromAccount(byTutor.get(id) ?? null));
  return out;
}
