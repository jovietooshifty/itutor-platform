// =====================================================
// TUTOR PAYOUT ADDRESS
// =====================================================
// GET  /api/tutor/payout-address  -> { address: PayoutAddress | null }
// POST /api/tutor/payout-address  -> save the address on the caller's payout account
//
// The address is kept in tutor_payout_accounts.payout_metadata (jsonb), next to
// the bank details, so it needs no migration. It can only be saved onto an
// existing account row; the address page keeps a draft in the browser when the
// tutor has not set the bank details up yet, and the wallet sends it with them.
// =====================================================

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { addressMissing, formatAddress, sanitizeAddress, type PayoutAddress } from '@/lib/tutor/payoutAddress';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function requireTutor() {
  const userClient = await getServerClient();
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return { error: 'Unauthorized', status: 401 as const };
  const { data: profile } = await userClient.from('profiles').select('role').eq('id', user.id).single();
  if (profile?.role !== 'tutor') return { error: 'Forbidden', status: 403 as const };
  return { user };
}

export async function GET() {
  const auth = await requireTutor();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const admin = getServiceClient();
  const { data, error } = await admin
    .from('tutor_payout_accounts')
    .select('payout_metadata')
    .eq('tutor_id', auth.user.id)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const meta = (data as { payout_metadata?: Record<string, unknown> | null } | null)?.payout_metadata ?? null;
  const details = meta?.address_details ? sanitizeAddress(meta.address_details) : null;
  const legacy = typeof meta?.address === 'string' ? meta.address : null;
  return NextResponse.json({ hasAccount: !!data, address: details, legacy: details ? null : legacy });
}

export async function POST(request: NextRequest) {
  const auth = await requireTutor();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await request.json().catch(() => ({}));
  const address: PayoutAddress = sanitizeAddress(body.address);
  const missing = addressMissing(address);
  if (missing) return NextResponse.json({ error: missing }, { status: 400 });

  const admin = getServiceClient();
  const { data: existing, error: readError } = await admin
    .from('tutor_payout_accounts')
    .select('payout_metadata')
    .eq('tutor_id', auth.user.id)
    .maybeSingle();
  if (readError) return NextResponse.json({ error: readError.message }, { status: 500 });
  if (!existing) {
    return NextResponse.json({ error: 'no_account', hasAccount: false }, { status: 409 });
  }

  const prior = (existing as { payout_metadata?: Record<string, unknown> | null }).payout_metadata ?? {};
  const { error } = await admin
    .from('tutor_payout_accounts')
    .update({
      payout_metadata: { ...prior, address_details: address, address: formatAddress(address) },
      updated_at: new Date().toISOString(),
    })
    .eq('tutor_id', auth.user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
