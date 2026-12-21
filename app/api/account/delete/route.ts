// POST /api/account/delete  { "confirm": "DELETE" }
//   200 { ok: true }
//   4xx { error }   (400 bad confirm, 401 signed out, 409 records we must keep)
//   500 { error }
//
// The one role-agnostic account deletion endpoint (student, parent, tutor).
// It deletes the CALLER's account only — there is no id in the body.
//
// REUSE, NOT A SECOND COPY. The actual deletion is the existing
// DELETE /api/delete-account handler, called in-process, so there is exactly
// one list of what gets removed. What it removes, in order:
//   - as a student: their group_enrollments and, for those enrolments,
//     subscription_payments, the payout_ledger rows tied to them,
//     subscription_refund_requests, and their credit_refund_liabilities;
//   - booking_messages they sent; ratings and sessions and bookings where they
//     are tutor OR student; tutor_subjects; user_subjects; their notifications;
//     messages they sent; parent_child_links either side; tutor_earnings;
//     tutor_availability_rules; tutor_video_provider_connections;
//     tutor_payout_accounts; tutor_verification; group_members rows;
//     group_reviews as tutor or student; fcm_tokens;
//   - verification files + the identity-provider session
//     (lib/verificationV2/accountDeletion);
//   - their Customer.io profile;
//   - the profiles row (everything with ON DELETE CASCADE goes with it), then
//     the auth user.
//
// THE GUARD BELOW IS NEW, AND IS WHY THIS IS NOT A THIN ALIAS. `payments.payer_id`
// and `payout_ledger.tutor_id` reference profiles with no ON DELETE action
// (migration 020), and so does recurring_lesson_templates (164). For anyone with
// such rows the old handler deletes sessions, bookings, ratings and messages
// first, then fails on the profile delete with a 500 — a half-deleted account
// whose money records survive only because the foreign key refused. Checking
// first means the account is either deleted whole or not touched at all, and
// payment and payout records — the financial/audit trail — are never removed by
// this endpoint. Such accounts are closed by support instead.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { DELETE as deleteAccount } from '@/app/api/delete-account/route';

export const dynamic = 'force-dynamic';

const KEPT_RECORDS_MESSAGE =
  'Your account has payment or payout records that iTutor has to keep, so it cannot be deleted here. Contact support and we will close it for you.';

async function hasRows(
  admin: ReturnType<typeof getServiceClient>,
  table: string,
  column: string,
  userId: string
): Promise<boolean | null> {
  const { count, error } = await admin.from(table).select('id', { count: 'exact', head: true }).eq(column, userId);
  if (error) {
    // A table missing on this environment cannot block the delete.
    if (/does not exist|schema cache/i.test(error.message)) return false;
    console.error(`[POST /api/account/delete] ${table} check failed:`, error.message);
    return null;
  }
  return (count ?? 0) > 0;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as { confirm?: unknown } | null;
    if (body?.confirm !== 'DELETE') {
      return NextResponse.json({ error: 'Type DELETE to confirm.' }, { status: 400 });
    }

    const server = await getServerClient();
    const {
      data: { user },
    } = await server.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const admin = getServiceClient();
    const checks = await Promise.all([
      hasRows(admin, 'payments', 'payer_id', user.id),
      hasRows(admin, 'payout_ledger', 'tutor_id', user.id),
      hasRows(admin, 'recurring_lesson_templates', 'tutor_id', user.id),
      hasRows(admin, 'recurring_lesson_templates', 'student_id', user.id),
      hasRows(admin, 'recurring_lesson_templates', 'parent_id', user.id),
    ]);
    if (checks.some((c) => c === null)) {
      return NextResponse.json({ error: 'Could not check your account. Nothing was deleted. Try again.' }, { status: 500 });
    }
    if (checks[0] || checks[1]) {
      return NextResponse.json({ error: KEPT_RECORDS_MESSAGE }, { status: 409 });
    }
    if (checks[2] || checks[3] || checks[4]) {
      return NextResponse.json(
        { error: 'You have recurring lessons set up. Cancel them first, or contact support.' },
        { status: 409 }
      );
    }

    const res = await deleteAccount();
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    if (res.ok && json.success) return NextResponse.json({ ok: true });
    return NextResponse.json({ error: json.error ?? 'Could not delete the account.' }, { status: res.status >= 400 ? res.status : 500 });
  } catch (err) {
    console.error('[POST /api/account/delete]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
