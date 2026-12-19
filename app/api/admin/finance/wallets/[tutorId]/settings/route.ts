// POST /api/admin/finance/wallets/:tutorId/settings  { schedule, minimumPayout }

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { logFinanceActivity } from '@/lib/finance/activity';
import { SCHEDULE_LABEL, type PayoutSchedule } from '@/lib/finance/refunds';
import { roundTtd } from '@/lib/finance/money';
import { errorResponse, isUuid } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: { tutorId: string } }) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  if (!isUuid(params.tutorId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await readJson(request);
  const schedule = body?.schedule as PayoutSchedule;
  const minimum = Number(body?.minimumPayout);
  if (!(schedule in SCHEDULE_LABEL)) return NextResponse.json({ error: 'Choose a payout schedule' }, { status: 400 });
  if (!Number.isFinite(minimum) || minimum < 0 || minimum > 100000) {
    return NextResponse.json({ error: 'Minimum payout must be TT$0 or more' }, { status: 400 });
  }

  const admin = getServiceClient();
  try {
    const { data: t } = await admin.from('profiles').select('role').eq('id', params.tutorId).maybeSingle();
    if ((t as any)?.role !== 'tutor') return NextResponse.json({ error: 'That account is not a tutor' }, { status: 400 });

    const { data: prev } = await admin
      .from('fin_tutor_settings')
      .select('payout_schedule, minimum_payout_ttd')
      .eq('tutor_id', params.tutorId)
      .maybeSingle();
    const { error } = await admin.from('fin_tutor_settings').upsert(
      { tutor_id: params.tutorId, payout_schedule: schedule, minimum_payout_ttd: roundTtd(minimum), updated_by: gate.actor.id },
      { onConflict: 'tutor_id' }
    );
    if (error) throw new Error(error.message);
    await logFinanceActivity(admin, gate.actor, {
      action: 'wallet.settings',
      entityType: 'tutor',
      entityId: params.tutorId,
      before: prev ?? null,
      after: { payout_schedule: schedule, minimum_payout_ttd: roundTtd(minimum) },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
