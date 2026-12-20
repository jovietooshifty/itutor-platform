// Supabase implementation of PayoutRepo. Server only.
// All writes go through the migration 315 functions (one transaction each).

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Actor, PayoutRepo } from './payoutService';
import { PayoutError, type PlannerLine, type TutorInfo, advanceKey } from './payouts';
import { loadBankDetails } from './bankDetails';
import { roundTtd } from './money';

type Admin = SupabaseClient<any, 'public', any>;

export const LINE_COLS =
  'id, tutor_id, student_id, due_date, paid_at, class_name, currency, owed_amount, allocated_amount, paid_amount, payout_status';

export function toPlannerLine(r: any, studentName?: string | null): PlannerLine {
  return {
    id: r.id,
    tutor_id: r.tutor_id,
    due_date: String(r.due_date).slice(0, 10),
    paid_at: r.paid_at,
    class_name: r.class_name,
    student_name: studentName ?? null,
    currency: r.currency === 'USD' ? 'USD' : 'TTD',
    owed_amount: r.owed_amount == null ? null : Number(r.owed_amount),
    allocated_amount: Number(r.allocated_amount ?? 0),
    paid_amount: Number(r.paid_amount ?? 0),
    payout_status: r.payout_status,
  };
}

async function studentNames(admin: Admin, rows: any[]) {
  const ids = Array.from(new Set(rows.map((r) => r.student_id).filter(Boolean)));
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  const { data } = await admin.from('profiles').select('id, full_name, display_name').in('id', ids);
  for (const p of (data ?? []) as any[]) map.set(p.id, p.full_name || p.display_name || 'Student');
  return map;
}

function rpcError(error: { message: string } | null) {
  // Messages raised by the functions are written for the admin to read.
  if (error) throw new PayoutError(error.message.replace(/^.*?ERROR:\s*/, ''));
}

export function createSupabasePayoutRepo(admin: Admin): PayoutRepo {
  return {
    async linesById(ids) {
      const out: any[] = [];
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await admin.from('fin_payment_lines').select(LINE_COLS).in('id', ids.slice(i, i + 200));
        if (error) throw new Error(error.message);
        out.push(...(data ?? []));
      }
      const names = await studentNames(admin, out);
      return out.map((r) => toPlannerLine(r, names.get(r.student_id)));
    },

    async payableLinesForTutors(tutorIds) {
      if (tutorIds.length === 0) return [];
      const { data, error } = await admin
        .from('fin_payment_lines')
        .select(LINE_COLS)
        .in('tutor_id', tutorIds)
        .eq('payout_status', 'scheduled');
      if (error) throw new Error(error.message);
      // Includes lines whose amount is missing, so callers can report them.
      const rows = (data ?? []).filter((r: any) => r.owed_amount == null || roundTtd(Number(r.owed_amount) - Number(r.allocated_amount ?? 0)) > 0);
      const names = await studentNames(admin, rows);
      return rows.map((r: any) => toPlannerLine(r, names.get(r.student_id)));
    },

    async tutorInfo(tutorIds) {
      const map = new Map<string, TutorInfo>();
      if (tutorIds.length === 0) return map;
      const [{ data: profiles, error }, banks] = await Promise.all([
        admin.from('profiles').select('id, role, full_name, display_name, email').in('id', tutorIds),
        loadBankDetails(admin, tutorIds),
      ]);
      if (error) throw new Error(error.message);
      for (const p of (profiles ?? []) as any[]) {
        if (p.role !== 'tutor') continue;
        const b = banks.get(p.id);
        map.set(p.id, {
          name: p.full_name || p.display_name || p.email || 'Tutor',
          bank: { TTD: b?.TTD.last4 ?? null, USD: b?.USD.last4 ?? null },
          bankMissing: { TTD: b?.TTD.missing ?? 'account number', USD: b?.USD.missing ?? 'account number' },
        });
      }
      return map;
    },

    async advanceBalances(tutorIds) {
      const map = new Map<string, number>();
      if (tutorIds.length === 0) return map;
      const [{ data: adv, error: aErr }, { data: pays, error: pErr }] = await Promise.all([
        admin.from('fin_tutor_advances').select('tutor_id, currency, amount').in('tutor_id', tutorIds),
        admin
          .from('fin_payouts')
          .select('tutor_id, currency, advance_applied')
          .in('tutor_id', tutorIds)
          .in('status', ['prepared', 'sent'])
          .gt('advance_applied', 0),
      ]);
      if (aErr || pErr) throw new Error((aErr || pErr)!.message);
      for (const a of (adv ?? []) as any[]) {
        const k = advanceKey(a.tutor_id, a.currency);
        map.set(k, roundTtd((map.get(k) ?? 0) + Number(a.amount)));
      }
      for (const p of (pays ?? []) as any[]) {
        const k = advanceKey(p.tutor_id, p.currency);
        map.set(k, roundTtd((map.get(k) ?? 0) - Number(p.advance_applied)));
      }
      return map;
    },

    async tutorsOnHold(tutorIds) {
      if (tutorIds.length === 0) return new Set();
      const { data, error } = await admin
        .from('fin_tutor_settings')
        .select('tutor_id')
        .in('tutor_id', tutorIds)
        .eq('on_hold', true);
      if (error) throw new Error(error.message);
      return new Set(((data ?? []) as any[]).map((r) => r.tutor_id));
    },

    async commitPlan(plan, actor: Actor) {
      const { error } = await admin.rpc('fin_commit_payout_plan', {
        p_plan: plan,
        p_actor_id: actor.id,
        p_actor_email: actor.email,
      });
      rpcError(error);
    },

    async markSent(payoutIds, paidOn, actor) {
      const { data, error } = await admin.rpc('fin_mark_payouts_sent', {
        p_payout_ids: payoutIds,
        p_paid_on: paidOn,
        p_actor_id: actor.id,
        p_actor_email: actor.email,
      });
      rpcError(error);
      return Number(data ?? 0);
    },

    async cancelPayout(payoutId, reason, actor) {
      const { error } = await admin.rpc('fin_cancel_payout', {
        p_payout_id: payoutId,
        p_reason: reason,
        p_actor_id: actor.id,
        p_actor_email: actor.email,
      });
      rpcError(error);
    },

    async payoutIdsInBatch(batchId) {
      const { data, error } = await admin.from('fin_payouts').select('id').eq('batch_id', batchId);
      if (error) throw new Error(error.message);
      return ((data ?? []) as any[]).map((r) => r.id);
    },
  };
}
