// POST /api/admin/finance/commission/preview  (body = a proposal)
// What tutors would get and what iTutor would keep per month, now vs. after
// the change. Saves nothing.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadActiveSubscriptions, loadNames, readJson } from '@/lib/finance/data';
import { loadCommissionContext } from '@/lib/finance/commissionStore';
import {
  applyProposal,
  parseProposal,
  previewProposal,
  resolveRate,
  toTtDate,
} from '@/lib/finance/commission';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const proposal = parseProposal(await readJson(request));
  if (typeof proposal === 'string') return NextResponse.json({ error: proposal }, { status: 400 });

  const admin = getServiceClient();
  try {
    const [ctx, subs] = await Promise.all([loadCommissionContext(admin), loadActiveSubscriptions(admin)]);
    const preview = previewProposal(
      ctx,
      proposal,
      subs.map((s) => ({ tutor_id: s.tutor_id, class_price_ttd: Number(s.class_price_ttd ?? 0) })),
      toTtDate(Date.now())
    );
    const ids = preview.tutors.map((t) => t.tutorId);
    if (proposal.kind !== 'standard') ids.push(proposal.tutorId);
    const names = await loadNames(admin, ids);

    // A tutor with no live subscription still gets a row, so the preview of
    // their own change is never empty.
    if (proposal.kind !== 'standard' && !preview.tutors.some((t) => t.tutorId === proposal.tutorId)) {
      const nowRate = resolveRate(ctx, proposal.tutorId, preview.asOf).rate;
      const newRate = resolveRate(applyProposal(ctx, proposal), proposal.tutorId, preview.asOf).rate;
      preview.tutors.unshift({
        tutorId: proposal.tutorId,
        classPrices: 0,
        nowRate,
        newRate,
        nowPay: 0,
        newPay: 0,
        changed: nowRate !== newRate,
      });
    }

    // A change in the past recalculates lines that are not yet paid out.
    let affectedScheduledLines = 0;
    if (proposal.kind !== 'exempt') {
      let q = admin
        .from('fin_payment_lines')
        .select('id', { count: 'exact', head: true })
        .eq('payout_status', 'scheduled')
        .eq('allocated_amount', 0)
        .gte('paid_at', `${proposal.effectiveFrom}T04:00:00Z`);
      if (proposal.kind === 'tutor_rate') q = q.eq('tutor_id', proposal.tutorId);
      affectedScheduledLines = (await q).count ?? 0;
    } else {
      affectedScheduledLines =
        (
          await admin
            .from('fin_payment_lines')
            .select('id', { count: 'exact', head: true })
            .eq('payout_status', 'scheduled')
            .eq('allocated_amount', 0)
            .eq('tutor_id', proposal.tutorId)
        ).count ?? 0;
    }

    return NextResponse.json({
      preview: {
        ...preview,
        tutors: preview.tutors.map((t) => ({
          ...t,
          name: t.tutorId ? names.get(t.tutorId)?.name ?? 'Unknown' : 'No tutor recorded',
        })),
      },
      affectedScheduledLines,
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
