// GET  /api/admin/finance/rules
// POST /api/admin/finance/rules  { discountCarrier: 'itutor'|'tutor', refundAfterPayout: 'advance'|'absorb' }
// Pay-by days is shown read only and cannot be changed here.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { logFinanceActivity } from '@/lib/finance/activity';
import { loadRules } from '@/lib/finance/rulesStore';
import { errorResponse } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  const admin = getServiceClient();
  try {
    const [rules, { data: meta }, { data: history }] = await Promise.all([
      loadRules(admin),
      admin.from('fin_payout_rules').select('updated_at, updated_by').eq('id', 1).maybeSingle(),
      admin
        .from('fin_activity_log')
        .select('id, actor_email, before, after, created_at')
        .eq('action', 'rules.update')
        .order('created_at', { ascending: false })
        .limit(50),
    ]);
    return NextResponse.json({ rules, updatedAt: (meta as any)?.updated_at ?? null, history: history ?? [] });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  const body = await readJson(request);
  const discountCarrier = body?.discountCarrier;
  const refundAfterPayout = body?.refundAfterPayout;
  if (discountCarrier !== 'itutor' && discountCarrier !== 'tutor') {
    return NextResponse.json({ error: 'Choose who carries a student discount' }, { status: 400 });
  }
  if (refundAfterPayout !== 'advance' && refundAfterPayout !== 'absorb') {
    return NextResponse.json({ error: 'Choose what happens to a refund after the tutor was paid' }, { status: 400 });
  }

  const admin = getServiceClient();
  try {
    const before = await loadRules(admin);
    if (before.discountCarrier === discountCarrier && before.refundAfterPayout === refundAfterPayout) {
      return NextResponse.json({ ok: true, unchanged: true });
    }
    const { error } = await admin.from('fin_payout_rules').upsert(
      { id: 1, discount_carrier: discountCarrier, refund_after_payout: refundAfterPayout, updated_by: gate.actor.id, updated_at: new Date().toISOString() },
      { onConflict: 'id' }
    );
    if (error) throw new Error(error.message);
    await logFinanceActivity(admin, gate.actor, {
      action: 'rules.update',
      entityType: 'rules',
      entityId: '1',
      before: { discount_carrier: before.discountCarrier, refund_after_payout: before.refundAfterPayout },
      after: { discount_carrier: discountCarrier, refund_after_payout: refundAfterPayout },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
