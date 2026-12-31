// Account deletion for people who have payment records (App Store 5.1.1(v)).
//
// Their money records have to be kept, so the profile row stays as an empty
// shell and everything personal is erased. The sign-in is soft-deleted, which
// removes the email, phone and Google/Apple identities without cascading into
// the records.
//
// An account with money still in motion is not closed: the person is told what
// to sort out first.

import type { SupabaseClient } from '@supabase/supabase-js';
import { removeCustomer } from '@/lib/customerio/sync';
import { revokeAppleTokens } from '@/lib/auth/appleTokens';
import { cleanupVerificationDataForAccountDeletion } from '@/lib/verificationV2/accountDeletion';

type Filter = (query: any) => any;

const LIVE_ENROLMENT = ['ACTIVE', 'GRACE', 'SECURED'];
const PAID = ['PAID', 'OVERDUE', 'PARTIALLY_REFUNDED'];

async function any(db: SupabaseClient, table: string, filter: Filter): Promise<boolean> {
  const { data, error } = await filter(db.from(table).select('*')).limit(1);
  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') return false;
    throw new Error(`${table} check failed: ${error.message}`);
  }
  return (data?.length ?? 0) > 0;
}

/** Why this account cannot be closed yet, or null. Throws if it cannot tell. */
export async function outstandingObligation(db: SupabaseClient, userId: string): Promise<string | null> {
  const { data: classes, error } = await db.from('groups').select('id').eq('tutor_id', userId);
  if (error) throw new Error(`groups check failed: ${error.message}`);
  const classIds = (classes ?? []).map((c: { id: string }) => c.id);
  const now = new Date().toISOString();
  const paidLive: Filter = (q) => q.in('status', LIVE_ENROLMENT).in('payment_status', PAID).eq('cancel_at_period_end', false);

  const [balance, wallet, payout, owed, refund, subscribed, teaching, lesson] = await Promise.all([
    any(db, 'tutor_balances', (q) => q.eq('tutor_id', userId).or('available_ttd.neq.0,pending_ttd.neq.0')),
    any(db, 'credit_wallets', (q) => q.eq('user_id', userId).or('available_ttd.neq.0,pending_ttd.neq.0,reserved_ttd.neq.0')),
    any(db, 'payout_requests', (q) => q.eq('tutor_id', userId).in('status', ['PENDING', 'APPROVED'])),
    any(db, 'payout_ledger', (q) => q.eq('tutor_id', userId).in('status', ['owed', 'release_ready', 'admin_hold'])),
    any(db, 'credit_refund_liabilities', (q) => q.eq('user_id', userId).eq('status', 'pending')),
    any(db, 'group_enrollments', (q) => paidLive(q.or(`student_id.eq.${userId},payer_id.eq.${userId}`))),
    classIds.length ? any(db, 'group_enrollments', (q) => paidLive(q.in('group_id', classIds))) : Promise.resolve(false),
    any(db, 'sessions', (q) =>
      q
        .or(`student_id.eq.${userId},tutor_id.eq.${userId}`)
        .in('status', ['SCHEDULED', 'JOIN_OPEN'])
        .gt('scheduled_start_at', now)
        .gt('charge_amount_ttd', 0)
    ),
  ]);

  if (subscribed) return 'You have a paid class that is still running. Cancel it first, then delete your account.';
  if (teaching) return 'Students are still paying for one of your classes. End the class first, then delete your account.';
  if (lesson) return 'You have a paid lesson coming up. Cancel it or wait until it has happened, then delete your account.';
  if (balance || wallet || payout || owed || refund) {
    return 'There is still money owed to or from this account. Email support@myitutor.com and we will settle it, then delete your account.';
  }
  return null;
}

/** The object path inside the public `avatars` bucket, if the URL points at one. */
export function avatarPath(url: string | null | undefined): string | null {
  const match = url?.match(/\/storage\/v1\/object\/public\/avatars\/([^?]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export async function closeAccountKeepingRecords(db: SupabaseClient, userId: string): Promise<void> {
  const must = async (step: string, run: PromiseLike<{ error: { code?: string; message: string } | null }>) => {
    const { error } = await run;
    if (error && error.code !== '42P01' && error.code !== 'PGRST205') throw new Error(`${step}: ${error.message}`);
  };

  // Personal files, while the URLs are still on the profile.
  const { data: profile } = await db.from('profiles').select('avatar_url, profile_banner_url').eq('id', userId).maybeSingle();
  const { data: listed } = await db.storage.from('avatars').list(userId);
  const files = [
    ...(listed ?? []).map((f: { name: string }) => `${userId}/${f.name}`),
    avatarPath(profile?.avatar_url),
    avatarPath(profile?.profile_banner_url),
  ].filter((p): p is string => !!p);
  if (files.length) await db.storage.from('avatars').remove(Array.from(new Set(files)));

  await cleanupVerificationDataForAccountDeletion(userId);
  await removeCustomer(userId);

  const gone: Array<[string, string]> = [
    ['notifications', 'user_id'],
    ['fcm_tokens', 'user_id'],
    ['push_tokens', 'user_id'],
    ['messages', 'sender_id'],
    ['booking_messages', 'sender_id'],
    ['stream_replies', 'author_id'],
    ['stream_posts', 'author_id'],
    ['user_subjects', 'user_id'],
    ['tutor_subjects', 'tutor_id'],
    ['tutor_availability_rules', 'tutor_id'],
    ['tutor_video_provider_connections', 'tutor_id'],
    ['tutor_payout_accounts', 'tutor_id'],
    ['tutor_verification', 'tutor_id'],
    ['tutor_verification_v2', 'tutor_id'],
    ['group_reviews', 'reviewer_id'],
    ['parent_child_links', 'parent_id'],
    ['parent_child_links', 'child_id'],
  ];
  for (const [table, column] of gone) await must(table, db.from(table).delete().eq(column, userId));

  // Memberships and enrolments are marked, not deleted: payments hang off them.
  await must('group_members', db.from('group_members').update({ status: 'removed' }).eq('user_id', userId));
  await must(
    'group_enrollments',
    db.from('group_enrollments').update({ status: 'CANCELLED', cancelled_at: new Date().toISOString() })
      .eq('student_id', userId).not('status', 'in', '(COMPLETED,CANCELLED)')
  );
  await must(
    'groups',
    db.from('groups').update({ status: 'ARCHIVED', archived_at: new Date().toISOString(), meeting_link: null, whatsapp_link: null, whatsapp_url: null })
      .eq('tutor_id', userId)
  );

  await must(
    'profiles',
    db.from('profiles').update({
      full_name: 'Deleted user',
      display_name: 'Deleted user',
      email: `deleted-${userId}@deleted.invalid`,
      username: null,
      phone_number: null,
      dob: null,
      gender: null,
      country: null,
      region: null,
      school: null,
      institution_id: null,
      subjects_of_study: null,
      teaching_levels: null,
      bio: null,
      avatar_url: null,
      profile_banner_url: null,
      intro_video_url: null,
      notification_preferences: null,
      parent_settings: null,
      first_touch: null,
      last_touch: null,
      signup_ref: null,
      marketing_consent: false,
      is_suspended: true,
      suspension_reason: 'Account deleted by its owner',
      suspended_at: new Date().toISOString(),
    }).eq('id', userId)
  );

  // Withdraw Sign in with Apple while the stored token still exists. Never throws.
  await revokeAppleTokens(userId);

  // Soft delete (second argument): a hard delete would cascade into the records.
  const { error } = await db.auth.admin.deleteUser(userId, true);
  if (error) throw new Error(`sign-in removal: ${error.message}`);
}
