// Payout actions for Finance (new). Server only.
//
// Each action: read what it needs through a PayoutRepo, build a plan with the
// pure planner (payouts.ts), then commit it in one transaction. The repo is
// Supabase in the app and an in-memory fake in the tests.

import type { Currency } from './money';
import {
  type PayoutMethod,
  type PayoutPlan,
  type PlanContext,
  type PlannerLine,
  type TutorInfo,
  PayoutError,
  isAmountMissing,
  isPayable,
  isDueWithin7,
  planAmountPayout,
  planLinesPayout,
} from './payouts';

export type Actor = { id: string; email: string | null };

export interface PayoutRepo {
  /** Lines by id (any status). */
  linesById(ids: string[]): Promise<PlannerLine[]>;
  /** Every open line of these tutors (scheduled; includes lines with a missing amount). */
  payableLinesForTutors(tutorIds: string[]): Promise<PlannerLine[]>;
  tutorInfo(tutorIds: string[]): Promise<Map<string, TutorInfo>>;
  /** Keyed advanceKey(tutor, currency). */
  advanceBalances(tutorIds: string[]): Promise<Map<string, number>>;
  tutorsOnHold(tutorIds: string[]): Promise<Set<string>>;
  commitPlan(plan: PayoutPlan, actor: Actor): Promise<void>;
  markSent(payoutIds: string[], paidOn: string, actor: Actor): Promise<number>;
  cancelPayout(payoutId: string, reason: string | null, actor: Actor): Promise<void>;
  payoutIdsInBatch(batchId: string): Promise<string[]>;
}

export type ServiceEnv = { today: string; newId: () => string };

async function context(repo: PayoutRepo, tutorIds: string[], env: ServiceEnv): Promise<PlanContext> {
  const [tutors, advances, onHold] = await Promise.all([
    repo.tutorInfo(tutorIds),
    repo.advanceBalances(tutorIds),
    repo.tutorsOnHold(tutorIds),
  ]);
  return { newId: env.newId, today: env.today, tutors, advances, onHold };
}

/** "Pay" link, "Pay selected as one batch", "Pay everything due", overview Pay. */
export async function payLines(repo: PayoutRepo, actor: Actor, lineIds: string[], env: ServiceEnv, note: string | null = null) {
  const ids = Array.from(new Set(lineIds)).slice(0, 2000);
  if (ids.length === 0) throw new PayoutError('Tick at least one line.');
  const all = await repo.linesById(ids);
  const lines = all.filter((l) => isPayable(l) || isAmountMissing(l));
  if (lines.length === 0) throw new PayoutError('Those lines are already paid or in a payout. Reload the page.');
  const tutorIds = Array.from(new Set(lines.map((l) => l.tutor_id!)));
  const plan = planLinesPayout(lines, await context(repo, tutorIds, env), note);
  await repo.commitPlan(plan, actor);
  return plan;
}

/** Everything due in the next 7 days or overdue, for some tutors. */
export async function payDueForTutors(repo: PayoutRepo, actor: Actor, tutorIds: string[], env: ServiceEnv) {
  // Lines with a missing amount are left out here (they are in Exceptions), so
  // one broken line never blocks paying everything else that is due.
  const lines = (await repo.payableLinesForTutors(tutorIds)).filter((l) => isPayable(l) && isDueWithin7(l, env.today));
  return payLines(repo, actor, lines.map((l) => l.id), env);
}

export async function payAmount(
  repo: PayoutRepo,
  actor: Actor,
  args: {
    kind: 'part' | 'one_off' | 'recorded';
    tutorId: string;
    currency: Currency;
    amount: number;
    method?: PayoutMethod | null;
    paidOn?: string | null;
    note?: string | null;
  },
  env: ServiceEnv
) {
  if (!args.tutorId) throw new PayoutError('Pick a tutor.');
  const [openLines, ctx] = await Promise.all([
    repo.payableLinesForTutors([args.tutorId]),
    context(repo, [args.tutorId], env),
  ]);
  if (!ctx.tutors.has(args.tutorId)) throw new PayoutError('That account is not a tutor.');
  const plan = planAmountPayout({ ...args, openLines }, ctx);
  await repo.commitPlan(plan, actor);
  return plan;
}

export async function markPayoutsSent(repo: PayoutRepo, actor: Actor, payoutIds: string[], paidOn: string | null, env: ServiceEnv) {
  const date = paidOn || env.today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new PayoutError('Enter the date it was paid.');
  if (date > env.today) throw new PayoutError('The date paid cannot be in the future.');
  return repo.markSent(payoutIds, date, actor);
}

export async function markBatchSent(repo: PayoutRepo, actor: Actor, batchId: string, paidOn: string | null, env: ServiceEnv) {
  const ids = await repo.payoutIdsInBatch(batchId);
  if (ids.length === 0) throw new PayoutError('That batch has no payouts.');
  return markPayoutsSent(repo, actor, ids, paidOn, env);
}

export async function cancelPayout(repo: PayoutRepo, actor: Actor, payoutId: string, reason: string | null) {
  return repo.cancelPayout(payoutId, reason?.trim() || null, actor);
}
