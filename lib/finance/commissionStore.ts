// Commission persistence for Finance (new). Server only.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { FinanceActor } from './access';
import { logFinanceActivity } from './activity';
import {
  type CommissionContext,
  type CommissionProposal,
  type RateRow,
  type TutorSettingRow,
  resolveRate,
  toTtDate,
} from './commission';
import { splitByRate } from './money';

type Admin = SupabaseClient<any, 'public', any>;

export async function loadCommissionContext(admin: Admin): Promise<CommissionContext> {
  const [{ data: rates, error: rErr }, { data: settings, error: sErr }] = await Promise.all([
    admin
      .from('fin_commission_rates')
      .select('id, tutor_id, rate_percent, effective_from, created_at'),
    admin.from('fin_tutor_settings').select('tutor_id, commission_exempt, on_hold'),
  ]);
  if (rErr) throw new Error(`Could not load commission rates: ${rErr.message}`);
  if (sErr) throw new Error(`Could not load tutor settings: ${sErr.message}`);
  return {
    rates: ((rates ?? []) as any[]).map((r) => ({
      id: r.id,
      tutor_id: r.tutor_id,
      rate_percent: r.rate_percent == null ? null : Number(r.rate_percent),
      effective_from: String(r.effective_from).slice(0, 10),
      created_at: r.created_at,
    })) as RateRow[],
    settings: new Map(((settings ?? []) as TutorSettingRow[]).map((s) => [s.tutor_id, s])),
  };
}

/**
 * Recomputes commission on lines still 'scheduled' (never in a batch, never
 * paid out), using the rate in effect on the day each student paid.
 * Returns how many lines changed.
 */
export async function recalculateScheduledLines(
  admin: Admin,
  ctx: CommissionContext,
  tutorId?: string
): Promise<number> {
  let q = admin
    .from('fin_payment_lines')
    .select('id, tutor_id, paid_at, class_price_ttd, class_price_usd, commission_rate_percent')
    .eq('payout_status', 'scheduled')
    .is('payout_id', null)
    // Nothing of it in any payout yet (migration 315).
    .eq('allocated_amount', 0)
    // Refunded lines keep the tutor amount the refund left (migration 316).
    .eq('refunded_ttd', 0);
  if (tutorId) q = q.eq('tutor_id', tutorId);
  const { data, error } = await q;
  if (error) throw new Error(`Could not load scheduled lines: ${error.message}`);

  let changed = 0;
  for (const l of (data ?? []) as any[]) {
    const { rate } = resolveRate(ctx, l.tutor_id, toTtDate(l.paid_at));
    if (Number(l.commission_rate_percent) === rate) continue;
    const split = splitByRate(Number(l.class_price_ttd ?? 0), rate);
    const usd = l.class_price_usd == null ? null : splitByRate(Number(l.class_price_usd), rate);
    const { error: uErr } = await admin
      .from('fin_payment_lines')
      .update({
        commission_rate_percent: rate,
        ...(l.class_price_ttd == null ? {} : { commission_ttd: split.commission, tutor_amount_ttd: split.tutorAmount }),
        ...(usd ? { commission_usd: usd.commission, tutor_amount_usd: usd.tutorAmount } : {}),
      })
      .eq('id', l.id)
      // Belt and braces: never touch a line that left 'scheduled' meanwhile.
      .eq('payout_status', 'scheduled')
      .is('payout_id', null)
      .eq('allocated_amount', 0)
    // Refunded lines keep the tutor amount the refund left (migration 316).
    .eq('refunded_ttd', 0);
    if (uErr) throw new Error(`Could not update line ${l.id}: ${uErr.message}`);
    changed += 1;
  }
  return changed;
}

/** Saves a commission change, logs it, and recalculates scheduled lines. */
export async function saveCommissionProposal(
  admin: Admin,
  actor: FinanceActor,
  p: CommissionProposal
): Promise<{ recalculated: number }> {
  const ctx = await loadCommissionContext(admin);

  if (p.kind === 'standard') {
    const previous = resolveRate({ ...ctx, settings: new Map() }, null, p.effectiveFrom).rate;
    const { data, error } = await admin
      .from('fin_commission_rates')
      .insert({
        tutor_id: null,
        rate_percent: p.ratePercent,
        effective_from: p.effectiveFrom,
        previous_rate_percent: previous,
        created_by: actor.id,
      })
      .select('id')
      .single();
    if (error) throw new Error(`Could not save the rate: ${error.message}`);
    await logFinanceActivity(admin, actor, {
      action: 'commission.standard_set',
      entityType: 'commission_rate',
      entityId: data.id,
      before: { rate_percent: previous },
      after: { rate_percent: p.ratePercent, effective_from: p.effectiveFrom },
    });
  } else if (p.kind === 'tutor_rate') {
    const previous = resolveRate(ctx, p.tutorId, p.effectiveFrom);
    const { data, error } = await admin
      .from('fin_commission_rates')
      .insert({
        tutor_id: p.tutorId,
        rate_percent: p.ratePercent,
        effective_from: p.effectiveFrom,
        previous_rate_percent: previous.rate,
        created_by: actor.id,
      })
      .select('id')
      .single();
    if (error) throw new Error(`Could not save the tutor rate: ${error.message}`);
    await logFinanceActivity(admin, actor, {
      action: p.ratePercent == null ? 'commission.tutor_rate_cleared' : 'commission.tutor_rate_set',
      entityType: 'tutor',
      entityId: p.tutorId,
      before: { rate_percent: previous.rate, source: previous.source },
      after: { rate_percent: p.ratePercent, effective_from: p.effectiveFrom, commission_rate_id: data.id },
    });
  } else {
    const prev = ctx.settings.get(p.tutorId);
    const { error } = await admin.from('fin_tutor_settings').upsert(
      {
        tutor_id: p.tutorId,
        commission_exempt: p.exempt,
        on_hold: prev?.on_hold ?? false,
        updated_by: actor.id,
      },
      { onConflict: 'tutor_id' }
    );
    if (error) throw new Error(`Could not save the tutor setting: ${error.message}`);
    await logFinanceActivity(admin, actor, {
      action: p.exempt ? 'commission.exempt_on' : 'commission.exempt_off',
      entityType: 'tutor',
      entityId: p.tutorId,
      before: { commission_exempt: prev?.commission_exempt ?? false },
      after: { commission_exempt: p.exempt },
    });
  }

  const fresh = await loadCommissionContext(admin);
  const recalculated = await recalculateScheduledLines(
    admin,
    fresh,
    p.kind === 'standard' ? undefined : p.tutorId
  );
  return { recalculated };
}
