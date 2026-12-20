// POST /api/admin/finance/mercury/match  { txnId, lineId }  — match by hand
// POST /api/admin/finance/mercury/match  { txnId, unmatch: true }

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { manualMatch, unmatch } from '@/lib/finance/mercuryStore';
import { errorResponse, isUuid } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  const body = await readJson(request);
  if (!isUuid(body?.txnId)) return NextResponse.json({ error: 'Pick a deposit' }, { status: 400 });
  const admin = getServiceClient();
  try {
    if (body.unmatch === true) await unmatch(admin, gate.actor, body.txnId);
    else {
      if (!isUuid(body?.lineId)) return NextResponse.json({ error: 'Pick a payment' }, { status: 400 });
      await manualMatch(admin, gate.actor, body.txnId, body.lineId);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
