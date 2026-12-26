// Money records that account deletion must never remove.
//
// Deleting a profile cascades far: bookings -> payments, sessions ->
// payout_ledger, classes -> subscription_payments (other students' payments),
// plus credit wallets and tutor balances. So the check runs BEFORE anything is
// deleted, and an account with any such record is closed by support instead.
// Unpaid checkouts (pending, expired, failed) are not money records.

import type { SupabaseClient } from '@supabase/supabase-js';

export const KEPT_RECORDS_MESSAGE =
  'Your account has payment, payout or credit records that iTutor has to keep, so it cannot be deleted here. Email support@myitutor.com and we will close it for you.';

export const CHECK_FAILED_MESSAGE = 'Could not check your account. Nothing was deleted. Try again.';

type Filter = (query: any) => any;

const PAID_BOOKING = ['succeeded', 'refunded', 'partially_refunded'];
const PAID_SUBSCRIPTION = ['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED', 'ACTIVATION_FAILED'];
const PAGE = 1000;
const CHUNK = 100;

/** A table this environment does not have holds no records. Any other error fails the check. */
function isMissingTable(error: { code?: string }): boolean {
  return error.code === '42P01' || error.code === 'PGRST205';
}

async function exists(db: SupabaseClient, table: string, filter: Filter): Promise<boolean> {
  const { data, error } = await filter(db.from(table).select('*')).limit(1);
  if (error) {
    if (isMissingTable(error)) return false;
    throw new Error(`${table} check failed: ${error.message}`);
  }
  return (data?.length ?? 0) > 0;
}

async function ids(db: SupabaseClient, table: string, filter: Filter): Promise<string[]> {
  const found: string[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await filter(db.from(table).select('id')).order('id').range(from, from + PAGE - 1);
    if (error) throw new Error(`${table} check failed: ${error.message}`);
    found.push(...(data ?? []).map((row: { id: string }) => row.id));
    if ((data?.length ?? 0) < PAGE) return found;
  }
}

async function existsIn(
  db: SupabaseClient,
  table: string,
  column: string,
  values: string[],
  filter: Filter = (q) => q
): Promise<boolean> {
  for (let i = 0; i < values.length; i += CHUNK) {
    if (await exists(db, table, (q) => filter(q.in(column, values.slice(i, i + CHUNK))))) return true;
  }
  return false;
}

/** True when deleting this user would destroy a money record. Throws if it cannot tell. */
export async function hasMoneyRecords(db: SupabaseClient, userId: string): Promise<boolean> {
  const own = (column: string): Filter => (q) => q.eq(column, userId);
  const either = (...columns: string[]): Filter => (q) => q.or(columns.map((c) => `${c}.eq.${userId}`).join(','));
  const paidSubscription: Filter = (q) => q.in('status', PAID_SUBSCRIPTION);
  const paidBooking: Filter = (q) => q.in('status', PAID_BOOKING);

  const direct = await Promise.all([
    exists(db, 'payments', (q) => paidBooking(own('payer_id')(q))),
    exists(db, 'subscription_payments', (q) => paidSubscription(either('student_id', 'payer_id')(q))),
    exists(db, 'subscription_payment_exceptions', own('student_id')),
    exists(db, 'payout_ledger', own('tutor_id')),
    exists(db, 'payout_requests', own('tutor_id')),
    exists(db, 'tutor_earnings', own('tutor_id')),
    exists(db, 'tutor_balances', (q) => own('tutor_id')(q).or('available_ttd.neq.0,pending_ttd.neq.0')),
    exists(db, 'credit_ledger', own('user_id')),
    exists(db, 'credit_wallets', (q) =>
      own('user_id')(q).or('available_ttd.neq.0,pending_ttd.neq.0,reserved_ttd.neq.0')
    ),
    exists(db, 'credit_refund_liabilities', (q) => own('user_id')(q).neq('status', 'cancelled')),
  ]);
  if (direct.some(Boolean)) return true;

  // Records that hang off rows the deletion would remove.
  const [bookings, sessions, classes, enrollments] = await Promise.all([
    ids(db, 'bookings', either('student_id', 'tutor_id')),
    ids(db, 'sessions', either('student_id', 'tutor_id')),
    ids(db, 'groups', own('tutor_id')),
    ids(db, 'group_enrollments', own('student_id')),
  ]);
  const members = [
    ...(await ids(db, 'group_members', own('user_id'))),
  ];
  for (let i = 0; i < classes.length; i += CHUNK) {
    members.push(...(await ids(db, 'group_members', (q) => q.in('group_id', classes.slice(i, i + CHUNK)))));
  }

  const linked = await Promise.all([
    existsIn(db, 'payments', 'booking_id', bookings, paidBooking),
    existsIn(db, 'payout_ledger', 'session_id', sessions),
    existsIn(db, 'subscription_payments', 'group_id', classes, paidSubscription),
    existsIn(db, 'subscription_refunds', 'enrollment_id', enrollments),
    existsIn(db, 'class_payments', 'class_member_id', members),
  ]);
  return linked.some(Boolean);
}
