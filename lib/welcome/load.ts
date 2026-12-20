// Server only. Gathers what lib/welcome/plan.ts reads, for ONE user.
//
// Reads go through the service client but are scoped to the user id the caller has
// already authenticated, so nothing here widens what a user can see about
// themselves. Every failure returns null: the flow fails OPEN, a user is never
// locked out because a read broke or migration 342 is not applied yet.

import { classNameLetterCount, CLASS_NAME_MIN_LETTERS } from '@/lib/classes/classNameRule';
import { addressComplete, sanitizeAddress } from '@/lib/tutor/payoutAddress';
import type { PlanInput } from './plan';

type Db = ReturnType<typeof import('@/lib/supabase/server').getServiceClient>;

const PROFILE_COLUMNS =
  'role, username, display_name, full_name, phone_number, school, institution_id, country, form_level, tutor_verification_status, welcome_back_version';

/** The class-name rule (lib/classes/classNameRule): under 3 letters, so "A1" and "12" both qualify. */
export const classNameTooShort = (name: string | null | undefined) =>
  classNameLetterCount(name) < CLASS_NAME_MIN_LETTERS;

export async function loadPlanInput(db: Db, userId: string): Promise<PlanInput | null> {
  const { data: profile, error } = await db.from('profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle();
  // A missing column fails the whole select, so before migration 342 this is null
  // and nobody is sent to the flow. That is the intended outcome.
  if (error || !profile) {
    if (error) console.error('[welcome-back] profile read failed:', error.message);
    return null;
  }
  const p = profile as Record<string, unknown>;
  const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : null);

  const input: PlanInput = {
    role: str('role'),
    username: str('username'),
    display_name: str('display_name'),
    full_name: str('full_name'),
    phone_number: str('phone_number'),
    school: str('school'),
    institution_id: str('institution_id'),
    country: str('country'),
    form_level: str('form_level'),
    tutor_verification_status: str('tutor_verification_status'),
    verificationV2Status: null,
    nameLocked: false,
    shortClass: null,
    payoutAddressMissing: false,
    welcomeBackVersion: typeof p.welcome_back_version === 'number' ? (p.welcome_back_version as number) : null,
  };

  if (input.role !== 'tutor') return input;

  // The ID check sets a verified tutor's legal name and locks it (migrations 277, 278).
  const { data: v2 } = await db
    .from('tutor_verification_v2')
    .select('name_locked_at, identity_status, status')
    .eq('tutor_id', userId)
    .maybeSingle();
  if (v2) {
    const row = v2 as { name_locked_at?: string | null; identity_status?: string | null; status?: string | null };
    input.verificationV2Status = row.status ?? null;
    input.nameLocked =
      !!row.name_locked_at || ['pending', 'processing', 'verified'].includes(row.identity_status ?? '');
  }

  const { data: classes } = await db
    .from('groups')
    .select('id, name')
    .eq('tutor_id', userId)
    .is('archived_at', null)
    .limit(200);
  const short = ((classes ?? []) as { id: string; name: string | null }[]).find((c) => classNameTooShort(c.name));
  if (short) input.shortClass = { id: short.id, name: short.name ?? '' };

  const { data: account } = await db
    .from('tutor_payout_accounts')
    .select('payout_metadata, payout_account_identifier')
    .eq('tutor_id', userId)
    .maybeSingle();
  if (account) {
    const row = account as { payout_metadata?: Record<string, unknown> | null; payout_account_identifier?: string | null };
    const meta = row.payout_metadata ?? {};
    const digits = (row.payout_account_identifier ?? '').replace(/\D/g, '');
    input.payoutLast4 = digits.length >= 4 ? digits.slice(-4) : null;
    const structured = meta.address_details ? addressComplete(sanitizeAddress(meta.address_details)) : false;
    const legacy = typeof meta.address === 'string' && meta.address.trim() !== '';
    input.payoutAddressMissing = !structured && !legacy;
  }

  return input;
}
