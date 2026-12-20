// GET /api/admin/finance/tutors/:id/balance
// What a tutor is owed right now per currency (oldest first), advances to
// recover per currency, bank details per currency (last 4 only), hold, and
// their payout currency. Used by the one-off / part / record forms.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { createSupabasePayoutRepo } from '@/lib/finance/payoutRepo';
import { advanceKey, isPayable, remainingToAllocate, sortOldestFirst } from '@/lib/finance/payouts';
import { roundTtd } from '@/lib/finance/money';
import { tutorPayoutCurrency } from '@/lib/finance/stripeSync';
import { errorResponse, isUuid } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  if (!isUuid(params.id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const admin = getServiceClient();
  const repo = createSupabasePayoutRepo(admin);
  try {
    const [lines, info, adv, hold, payoutCurrency] = await Promise.all([
      repo.payableLinesForTutors([params.id]),
      repo.tutorInfo([params.id]),
      repo.advanceBalances([params.id]),
      repo.tutorsOnHold([params.id]),
      tutorPayoutCurrency(admin, params.id),
    ]);
    const t = info.get(params.id);
    if (!t) return NextResponse.json({ error: 'That account is not a tutor' }, { status: 404 });
    const sorted = sortOldestFirst(lines);
    const owed = { TTD: 0, USD: 0 };
    for (const l of sorted) if (isPayable(l)) owed[l.currency] = roundTtd(owed[l.currency] + remainingToAllocate(l));
    return NextResponse.json({
      tutor: { id: params.id, name: t.name, bank: t.bank, bankMissing: t.bankMissing ?? {} },
      payoutCurrency,
      owed,
      advance: {
        TTD: Math.max(0, adv.get(advanceKey(params.id, 'TTD')) ?? 0),
        USD: Math.max(0, adv.get(advanceKey(params.id, 'USD')) ?? 0),
      },
      onHold: hold.has(params.id),
      lines: sorted.map((l) => ({
        id: l.id,
        due_date: l.due_date,
        class_name: l.class_name,
        student_name: l.student_name,
        currency: l.currency,
        remaining: remainingToAllocate(l),
        amount_missing: l.owed_amount == null,
      })),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
