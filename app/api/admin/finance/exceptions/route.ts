// GET  /api/admin/finance/exceptions[?count=1] — everything that needs a person.
// POST /api/admin/finance/exceptions  { kind, refId, note? } — close an item
//      that needs no money change (only the dismissable kinds).

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { DISMISSABLE, EXCEPTION_LABEL, type ExceptionKind, loadExceptions } from '@/lib/finance/exceptions';
import { logFinanceActivity } from '@/lib/finance/activity';
import { errorResponse, serviceEnv } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  try {
    const items = await loadExceptions(getServiceClient(), serviceEnv().today);
    if (new URL(request.url).searchParams.get('count') === '1') return NextResponse.json({ count: items.length });
    return NextResponse.json({
      count: items.length,
      items: items.map((i) => ({ ...i, label: EXCEPTION_LABEL[i.kind] })),
    });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  const body = await readJson(request);
  const kind = body?.kind as ExceptionKind;
  const refId = typeof body?.refId === 'string' ? body.refId.slice(0, 200) : '';
  if (!DISMISSABLE.has(kind) || !refId) return NextResponse.json({ error: 'This item cannot be closed that way' }, { status: 400 });
  const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 300) : '';
  if (note.length < 3) return NextResponse.json({ error: 'Say why it can be closed' }, { status: 400 });

  const admin = getServiceClient();
  try {
    const { error } = await admin
      .from('fin_exception_dismissals')
      .upsert({ kind, ref_id: refId, note, dismissed_by: gate.actor.id, dismissed_at: new Date().toISOString() }, { onConflict: 'kind,ref_id' });
    if (error) throw new Error(error.message);
    await logFinanceActivity(admin, gate.actor, { action: 'exception.dismiss', entityType: kind, entityId: refId, note });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
