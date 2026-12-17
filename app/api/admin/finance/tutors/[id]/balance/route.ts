// GET /api/admin/finance/tutors/:id/balance
// What a tutor is owed right now (oldest first), any advance to recover, and
// whether they are on hold. Used by the one-off / part / record forms.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { createSupabasePayoutRepo } from '@/lib/finance/payoutRepo';
import { remainingToAllocate, sortOldestFirst } from '@/lib/finance/payouts';
import { roundTtd } from '@/lib/finance/money';
import { errorResponse, isUuid } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  if (!isUuid(params.id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const repo = createSupabasePayoutRepo(getServiceClient());
  try {
    const [lines, info, adv, hold] = await Promise.all([
      repo.payableLinesForTutors([params.id]),
      repo.tutorInfo([params.id]),
      repo.advanceBalances([params.id]),
      repo.tutorsOnHold([params.id]),
    ]);
    if (!info.has(params.id)) return NextResponse.json({ error: 'That account is not a tutor' }, { status: 404 });
    const sorted = sortOldestFirst(lines);
    return NextResponse.json({
      tutor: { id: params.id, ...info.get(params.id) },
      owed: roundTtd(sorted.reduce((s, l) => s + remainingToAllocate(l), 0)),
      advance: adv.get(params.id) ?? 0,
      onHold: hold.has(params.id),
      lines: sorted.map((l) => ({
        id: l.id,
        due_date: l.due_date,
        class_name: l.class_name,
        student_name: l.student_name,
        remaining_ttd: remainingToAllocate(l),
      })),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
