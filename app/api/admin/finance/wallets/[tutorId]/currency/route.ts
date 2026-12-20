// POST /api/admin/finance/wallets/:tutorId/currency  { currency: 'TTD' | 'USD' }
// Logged. Refused while the tutor has a prepared payout or a part-paid line
// (enforced in fin_set_tutor_currency, migration 317). Their open lines move
// to the new currency; any line without a Stripe amount in that currency
// shows as "amount missing" in Exceptions.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { errorResponse, isUuid } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: { tutorId: string } }) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  if (!isUuid(params.tutorId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await readJson(request);
  const currency = body?.currency;
  if (currency !== 'TTD' && currency !== 'USD') return NextResponse.json({ error: 'Choose TTD or USD' }, { status: 400 });

  const admin = getServiceClient();
  try {
    const { data: t } = await admin.from('profiles').select('role').eq('id', params.tutorId).maybeSingle();
    if ((t as any)?.role !== 'tutor') return NextResponse.json({ error: 'That account is not a tutor' }, { status: 400 });
    const { data, error } = await admin.rpc('fin_set_tutor_currency', {
      p_tutor: params.tutorId,
      p_currency: currency,
      p_actor_id: gate.actor.id,
      p_actor_email: gate.actor.email,
    });
    if (error) return NextResponse.json({ error: error.message.replace(/^.*?ERROR:\s*/, '') }, { status: 409 });
    return NextResponse.json({ ok: true, linesMoved: Number(data ?? 0) });
  } catch (err) {
    return errorResponse(err);
  }
}
