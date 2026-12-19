// POST /api/admin/finance/wallets/:tutorId/hold  { on: true, reason } | { on: false }
// A held tutor keeps earning, but nothing can be paid to them until released.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { createSupabaseHoldRepo } from '@/lib/finance/refundRepo';
import { holdTutor, releaseHold } from '@/lib/finance/refundService';
import { errorResponse, isUuid } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: { tutorId: string } }) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  if (!isUuid(params.tutorId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const admin = getServiceClient();
  const { data: t } = await admin.from('profiles').select('role').eq('id', params.tutorId).maybeSingle();
  if ((t as any)?.role !== 'tutor') return NextResponse.json({ error: 'That account is not a tutor' }, { status: 400 });

  const body = await readJson(request);
  const repo = createSupabaseHoldRepo(admin);
  try {
    if (body?.on === true) await holdTutor(repo, gate.actor, params.tutorId, typeof body.reason === 'string' ? body.reason : '');
    else await releaseHold(repo, gate.actor, params.tutorId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
