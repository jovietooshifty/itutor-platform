// Supabase implementation of PayoutRepo. Server only.
// All writes go through the migration 315 functions (one transaction each).

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Actor, PayoutRepo } from './payoutService';
import { PayoutError, type PlannerLine, type TutorInfo, bankLast4 } from './payouts';
import { roundTtd } from './money';

type Admin = SupabaseClient<any, 'public', any>;

const LINE_COLS =
  'id, tutor_id, student_id, due_date, paid_at, class_name, tutor_amount_ttd, allocated_ttd, paid_ttd, payout_status';

export function toPlannerLine(r: any, studentName?: string | null): PlannerLine {
  return {
    id: r.id,
    tutor_id: r.tutor_id,
    due_date: String(r.due_date).slice(0, 10),
    paid_at: r.paid_at,
    class_name: r.class_name,
    student_name: studentName ?? null,
    tutor_amount_ttd: Number(r.tutor_amount_ttd),
    allocated_ttd: Number(r.allocated_ttd ?? 0),
    paid_ttd: Number(r.paid_ttd ?? 0),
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
      const rows = (data ?? []).filter((r: any) => roundTtd(Number(r.tutor_amount_ttd) - Number(r.allocated_ttd ?? 0)) > 0);
      const names = await studentNames(admin, rows);
      return rows.map((r: any) => toPlannerLine(r, names.get(r.student_id)));
    },

    async tutorInfo(tutorIds) {
      const map = new Map<string, TutorInfo>();
      if (tutorIds.length === 0) return map;
      const [{ data: profiles, error }, { data: accounts }] = await Promise.all([
        admin.from('profiles').select('id, role, full_name, display_name, email').in('id', tutorIds),
        admin.from('tutor_payout_accounts').select('tutor_id, payout_account_identifier').in('tutor_id', tutorIds),
      ]);
      if (error) throw new Error(error.message);
      const bank = new Map(((accounts ?? []) as any[]).map((a) => [a.tutor_id, bankLast4(a.payout_account_identifier)]));
      for (const p of (profiles ?? []) as any[]) {
        if (p.role !== 'tutor') continue;
        map.set(p.id, { name: p.full_name || p.display_name || p.email || 'Tutor', bankLast4: bank.get(p.id) ?? null });
      }
      return map;
    },

    async advanceBalances(tutorIds) {
      const map = new Map<string, number>();
      if (tutorIds.length === 0) return map;
      const [{ data: adv, error: aErr }, { data: pays, error: pErr }] = await Promise.all([
        admin.from('fin_tutor_advances').select('tutor_id, amount_ttd').in('tutor_id', tutorIds),
        admin
          .from('fin_payouts')
          .select('tutor_id, advance_applied_ttd')
          .in('tutor_id', tutorIds)
          .in('status', ['prepared', 'sent'])
          .gt('advance_applied_ttd', 0),
      ]);
      if (aErr || pErr) throw new Error((aErr || pErr)!.message);
      for (const a of (adv ?? []) as any[]) map.set(a.tutor_id, roundTtd((map.get(a.tutor_id) ?? 0) + Number(a.amount_ttd)));
      for (const p of (pays ?? []) as any[]) map.set(p.tutor_id, roundTtd((map.get(p.tutor_id) ?? 0) - Number(p.advance_applied_ttd)));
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
