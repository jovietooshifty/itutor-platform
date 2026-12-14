// Tells tutors when their commission rate changes (T31, 13 Dec 2026).
//
// Called by the admin commission routes (app/api/admin/tutor-commissions/*)
// AFTER the setting is saved, with the effective rate before and after for
// each affected tutor. Only tutors whose effective rate actually moved are
// told. A notification that fails to write never undoes the change.
//
// THE TYPE. notifications.type has a CHECK constraint; an unknown type is
// rejected and, with a swallowed error, lost silently. 'commission_changed' is
// added by migration 340 (UNAPPLIED when this was written). Until it is
// applied the insert falls back to 'payout_released', an allowed type no UI
// special-cases (it only renders title, message and link).

import type { SupabaseClient } from '@supabase/supabase-js';
import { getEffectiveCommissionRate } from '@/lib/utils/commissionCalculator';

const PRIMARY_TYPE = 'commission_changed';
const FALLBACK_TYPE = 'payout_released';
const CHUNK = 500;

export type RateChange = { tutorId: string; before: number; after: number };

const pct = (rate: number) => {
  const v = Math.round(rate * 10000) / 100;
  return `${Number.isInteger(v) ? v : v.toFixed(2).replace(/0$/, '')}%`;
};

/** Effective rate (decimal) for many tutors at once, from the current settings. */
export async function effectiveRates(admin: SupabaseClient, tutorIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (tutorIds.length === 0) return out;
  // The resolver reads the per-tutor row then the global row; reading the global
  // once and the per-tutor rows in bulk gives the same answer without N round trips.
  const globalRate = await getEffectiveCommissionRate(admin, null, 0);
  const perTutor = new Map<string, number>();
  for (let i = 0; i < tutorIds.length; i += CHUNK) {
    const { data } = await admin
      .from('tutor_commission_settings')
      .select('tutor_id, commission_mode, commission_rate')
      .in('tutor_id', tutorIds.slice(i, i + CHUNK));
    for (const r of (data ?? []) as Array<{ tutor_id: string; commission_mode: string; commission_rate: number | null }>) {
      if (r.commission_mode === 'constant' && r.commission_rate != null) {
        const v = Number(r.commission_rate) / 100;
        perTutor.set(r.tutor_id, !Number.isFinite(v) || v < 0 ? 0 : Math.min(v, 1));
      }
    }
  }
  for (const id of tutorIds) out.set(id, perTutor.get(id) ?? globalRate);
  return out;
}

export async function notifyCommissionChanges(admin: SupabaseClient, changes: RateChange[]): Promise<number> {
  const moved = changes.filter((c) => Math.abs(c.before - c.after) > 0.00001);
  if (moved.length === 0) return 0;

  const rows = moved.map((c) => ({
    user_id: c.tutorId,
    title: `Your commission is now ${pct(c.after)}`,
    message:
      c.after < c.before
        ? `iTutor lowered your commission from ${pct(c.before)} to ${pct(c.after)}. It applies to new payments from now on.`
        : `iTutor changed your commission from ${pct(c.before)} to ${pct(c.after)}. It applies to new payments from now on.`,
    link: '/tutor/wallet',
    is_read: false,
    metadata: { before: c.before, after: c.after },
  }));

  let sent = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const batch = rows.slice(i, i + CHUNK);
    try {
      const first = await admin.from('notifications').insert(batch.map((r) => ({ ...r, type: PRIMARY_TYPE })));
      if (!first.error) {
        sent += batch.length;
        continue;
      }
      const second = await admin.from('notifications').insert(batch.map((r) => ({ ...r, type: FALLBACK_TYPE })));
      if (second.error) console.error('[commissionNotify] insert failed:', second.error.message);
      else sent += batch.length;
    } catch (e) {
      console.error('[commissionNotify] insert threw:', e);
    }
  }
  return sent;
}
