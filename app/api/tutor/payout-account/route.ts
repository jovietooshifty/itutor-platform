// =====================================================
// TUTOR PAYOUT ACCOUNT
// =====================================================
// GET  /api/tutor/payout-account     → returns the caller's account
// POST /api/tutor/payout-account     → upsert bank details
//
// Tutors-only. Money flows iTutor → tutor's bank via the admin
// payout CSV pipeline (see /api/admin/payouts/*).
// =====================================================

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { addressMissing, formatAddress, sanitizeAddress } from '@/lib/tutor/payoutAddress';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function requireTutor() {
  const userClient = await getServerClient();
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return { error: 'Unauthorized', status: 401 as const };

  const { data: profile } = await userClient
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single();

  if (profile?.role !== 'tutor') {
    return { error: 'Forbidden', status: 403 as const };
  }

  return { user };
}

export async function GET() {
  const auth = await requireTutor();
  if ('error' in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const admin = getServiceClient();
  const { data, error } = await admin
    .from('tutor_payout_accounts')
    .select('payout_name, payout_account_identifier, bank_name, branch, account_type, verified_at, updated_at, payout_metadata')
    .eq('tutor_id', auth.user.id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) return NextResponse.json({ account: null });

  // The address lives in payout_metadata (jsonb, migration 020), so it needed no
  // new column. Hand it back as a plain field and keep the blob server-side.
  const { payout_metadata, ...account } = data as typeof data & { payout_metadata: Record<string, unknown> | null };
  const address = typeof payout_metadata?.address === 'string' ? payout_metadata.address : null;
  const address_details = payout_metadata?.address_details ? sanitizeAddress(payout_metadata.address_details) : null;
  return NextResponse.json({ account: { ...account, address, address_details } });
}

export async function POST(request: NextRequest) {
  const auth = await requireTutor();
  if ('error' in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => ({}));
  const payoutName = (body.payout_name ?? '').toString().trim();
  const accountNumber = (body.payout_account_identifier ?? '').toString().trim();
  const bankName = (body.bank_name ?? '').toString().trim();
  const branch = (body.branch ?? '').toString().trim();
  const accountType = (body.account_type ?? '').toString().trim();
  // Optional here so the older payout forms, which do not send it, keep working.
  // When it is sent it replaces the stored one; when it is not, the stored one stays.
  // The structured form (address page) wins over the single string.
  const details = body.address_details ? sanitizeAddress(body.address_details) : null;
  if (details) {
    const missing = addressMissing(details);
    if (missing) return NextResponse.json({ error: missing }, { status: 400 });
  }
  const address = details
    ? formatAddress(details)
    : typeof body.address === 'string' ? body.address.replace(/\s+/g, ' ').trim() : null;

  if (address !== null && address.length > 500) {
    return NextResponse.json({ error: 'Address must be 500 characters or fewer' }, { status: 400 });
  }

  if (!payoutName || !accountNumber || !bankName || !branch) {
    return NextResponse.json(
      { error: 'payout_name, account number, bank name, and branch are required' },
      { status: 400 }
    );
  }

  if (accountType && !['chequing', 'savings'].includes(accountType)) {
    return NextResponse.json(
      { error: 'account_type must be "chequing" or "savings"' },
      { status: 400 }
    );
  }

  const admin = getServiceClient();

  // payout_metadata may already hold other keys; merge rather than overwrite.
  let metadata: Record<string, unknown> | undefined;
  if (address !== null) {
    const { data: existing } = await admin
      .from('tutor_payout_accounts')
      .select('payout_metadata')
      .eq('tutor_id', auth.user.id)
      .maybeSingle();
    const prior = (existing as { payout_metadata?: Record<string, unknown> | null } | null)?.payout_metadata ?? {};
    metadata = { ...prior, address, ...(details ? { address_details: details } : {}) };
  }

  const { error } = await admin
    .from('tutor_payout_accounts')
    .upsert(
      {
        tutor_id: auth.user.id,
        provider: 'bank',
        payout_name: payoutName,
        payout_account_identifier: accountNumber,
        bank_name: bankName,
        branch,
        account_type: accountType || null,
        ...(metadata ? { payout_metadata: metadata } : {}),
        verified_at: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'tutor_id' }
    );

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
