/**
 * "A class with a paying student cannot be archived" — the app side of
 * migration 344. The rule itself lives in the database (a trigger on groups),
 * so no route can skip it. This file asks the same question up front, so the
 * tutor or admin gets a clear message, and recognises the trigger's error when
 * a write is refused anyway (a race, or a path that did not ask first).
 *
 * "Paying student" = a live / grace / suspended subscription, a payment in
 * progress (including a cash hold), or a cash or one-time payment for teaching
 * not yet delivered. Secure-spot pre-orders are deliberately NOT included: the
 * archive routes refund them.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

export const PAYING_STUDENTS_CODE = 'class_has_paying_students';

export type PayingReason =
  | 'subscription'
  | 'payment_in_progress'
  | 'cash_undelivered'
  | 'one_time_undelivered'
  /** A paid crash-course place. The tutor's archive refunds these in full, so the tutor routes ignore it. */
  | 'crash_course_place';

export type PayingStudentBlock =
  | { status: 'clear' }
  | { status: 'blocked'; students: number; reasons: PayingReason[] }
  /** The database function is missing (migration 344 not applied) or the read failed. */
  | { status: 'unknown' };

const REASON_TEXT: Record<PayingReason, string> = {
  subscription: 'an active subscription',
  payment_in_progress: 'a payment in progress',
  cash_undelivered: 'a cash payment for classes that have not happened yet',
  one_time_undelivered: 'a one-time payment for classes that have not happened yet',
  crash_course_place: 'a paid crash-course place',
};

export function isPayingStudentsError(err: unknown): boolean {
  const e = err as { message?: string; details?: string } | null;
  return Boolean(e && typeof e.message === 'string' && e.message.includes(PAYING_STUDENTS_CODE));
}

/** One sentence for the person who was blocked. `who` changes only the closing advice. */
export function payingStudentsMessage(block: { students: number; reasons?: PayingReason[] } | null, who: 'tutor' | 'admin' = 'tutor'): string {
  const n = block?.students ?? 0;
  const count = n > 0 ? `${n} student${n === 1 ? ' is' : 's are'} paying for this class` : 'A student is paying for this class';
  const why = (block?.reasons ?? []).map((r) => REASON_TEXT[r]);
  const detail = why.length ? ` (${why.join(', ')})` : '';
  const advice =
    who === 'admin'
      ? ' It cannot be archived or deleted until their subscriptions and payments are cancelled, refunded or finished. This cannot be overridden.'
      : ' You can’t archive or delete it until their subscriptions end or are cancelled and their payments are settled. Contact support if you need help.';
  return `${count}${detail}.${advice}`;
}

/**
 * What the guard sees for one class. Never throws: a failed read is 'unknown'.
 *
 * `refundsCourseFees` is for the routes that go on to refund every paid
 * crash-course place (the tutor's archive / cancel): those places do not block.
 * Admin archive, permanent delete and the daily job do not refund, so they leave
 * it off and a paid crash-course place blocks.
 */
export async function payingStudentBlock(
  db: SupabaseClient,
  groupId: string,
  opts: { refundsCourseFees?: boolean } = {},
): Promise<PayingStudentBlock> {
  const { data, error } = await db.rpc('class_paying_students', { p_group: groupId });
  if (error) return { status: 'unknown' };
  const rows = ((data ?? []) as Array<{ student_id: string; reason: PayingReason }>).filter(
    (r) => !(opts.refundsCourseFees && r.reason === 'crash_course_place'),
  );
  if (rows.length === 0) return { status: 'clear' };
  return {
    status: 'blocked',
    students: new Set(rows.map((r) => r.student_id)).size,
    reasons: Array.from(new Set(rows.map((r) => r.reason))),
  };
}

/**
 * Which of these classes have a paying student. `null` means the answer could
 * not be had (function missing, query failed): callers that ARCHIVE must treat
 * that as "do nothing", never as "none".
 */
export async function classIdsWithPayingStudents(db: SupabaseClient, groupIds: string[]): Promise<Set<string> | null> {
  const out = new Set<string>();
  const SIZE = 200;
  for (let i = 0; i < groupIds.length; i += SIZE) {
    const { data, error } = await db.rpc('class_ids_with_paying_students', { p_groups: groupIds.slice(i, i + SIZE) });
    if (error) return null;
    for (const id of (data ?? []) as string[]) out.add(String(id));
  }
  return out;
}

/** The 409 body every archive / delete route returns when blocked. */
export function payingStudentsResponseBody(block: { students: number; reasons?: PayingReason[] }, who: 'tutor' | 'admin' = 'tutor') {
  return {
    error: payingStudentsMessage(block, who),
    code: PAYING_STUDENTS_CODE,
    paying_students: block.students,
    reasons: block.reasons ?? [],
  };
}
