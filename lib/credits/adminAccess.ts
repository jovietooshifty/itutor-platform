// Who may see and change the credit programme from the admin panel.
//
// requireAdmin('full') admits reviewers as well as admins (is_reviewer OR
// role 'admin'). Reading the credit reports is fine for both; anything that
// moves money or changes the rules — settings, adjustments, campaign codes,
// reversals — needs role 'admin'.
//
// Campaign codes are the one exception: the marketing role runs campaigns
// (Marketing Admin Account Spec). A route opts in with { marketing: true };
// only the campaign-code routes do. The programme switches, manual
// adjustments, the credits report and redemption reversals do not, so they
// stay admin-only.

import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/middleware/adminAuth';

export interface CreditAdmin {
  id: string;
  email: string | null;
  role: string | null;
  canWrite: boolean;
}

export async function requireCreditAdmin(
  opts: { write?: boolean; marketing?: boolean } = {}
): Promise<{ error: NextResponse; admin: null } | { error: null; admin: CreditAdmin }> {
  const { error, profile } = await requireAdmin(opts.marketing ? 'marketing' : 'full');
  if (error) return { error, admin: null };
  if (!profile) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }), admin: null };
  }
  const canWrite = profile.role === 'admin' || (opts.marketing === true && profile.role === 'marketing');
  if (opts.write && !canWrite) {
    return {
      error: NextResponse.json({ error: 'Only an admin can change credits' }, { status: 403 }),
      admin: null,
    };
  }
  return {
    error: null,
    admin: { id: profile.id, email: profile.email ?? null, role: profile.role ?? null, canWrite },
  };
}
