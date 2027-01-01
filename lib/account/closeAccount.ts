// Account deletion for people who have payment records (App Store 5.1.1(v)).
//
// Their money records have to be kept, so the profile row stays as an empty
// shell and everything personal is erased. The sign-in is soft-deleted, which
// removes the email, phone and Google/Apple identities without cascading into
// the records. Uploaded files are removed for every deleted account.
//
// An account with money still in motion is not closed: the person is told what
// to sort out first.

import type { SupabaseClient } from '@supabase/supabase-js';
import { removeCustomer } from '@/lib/customerio/sync';
import { revokeAppleTokens } from '@/lib/auth/appleTokens';
import { cleanupVerificationDataForAccountDeletion } from '@/lib/verificationV2/accountDeletion';
import { classIdsWithPayingStudents } from '@/lib/server/classPayingStudents';
import { UUID_RE } from '@/lib/messaging/safety';

type Filter = (query: any) => any;

const LIVE_ENROLMENT = ['ACTIVE', 'GRACE', 'SECURED'];
const PAID = ['PAID', 'OVERDUE', 'PARTIALLY_REFUNDED'];
// Buckets whose paths start with the uploader's id.
const OWN_FOLDER_BUCKETS = ['avatars', 'message-attachments', 'group-stream-attachments'];
const LIST_PAGE = 1000;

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
  const { data: classes, error } = await db.from('groups').select('id, archived_at').eq('tutor_id', userId);
  if (error) throw new Error(`groups check failed: ${error.message}`);
  const classIds = (classes ?? []).map((c: { id: string }) => c.id);
  // The database refuses to archive a class with a paying student (migration 344),
  // which counts more than the checks below: a subscription cancelled but still in
  // its paid period, a cash hold. Ask the same rule here, before anything is erased.
  const unarchived = (classes ?? []).filter((c: { archived_at: string | null }) => !c.archived_at).map((c: { id: string }) => c.id);
  const paying = await classIdsWithPayingStudents(db, unarchived);
  if (paying === null) throw new Error('paying students check failed');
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
  if (teaching || paying.size > 0) {
    return 'Students are still paying for one of your classes. You can delete your account once their payments have finished. Email support@myitutor.com if you need help.';
  }
  if (lesson) return 'You have a paid lesson coming up. Cancel it or wait until it has happened, then delete your account.';
  if (balance || wallet || payout || owed || refund) {
    return 'There is still money owed to or from this account. Email support@myitutor.com and we will settle it, then delete your account.';
  }
  return null;
}

/** Every file under a folder, however deep. Folders come back with no id. */
async function filesUnder(db: SupabaseClient, bucket: string, folder: string): Promise<string[]> {
  const found: string[] = [];
  for (let offset = 0; ; offset += LIST_PAGE) {
    const { data, error } = await db.storage.from(bucket).list(folder, { limit: LIST_PAGE, offset });
    if (error) throw new Error(error.message);
    for (const entry of data ?? []) {
      const path = `${folder}/${entry.name}`;
      if (entry.id) found.push(path);
      else found.push(...(await filesUnder(db, bucket, path)));
    }
    if ((data?.length ?? 0) < LIST_PAGE) return found;
  }
}

/** Homework this person handed in. Read it before their rows are removed. */
export async function homeworkFiles(db: SupabaseClient, userId: string): Promise<string[]> {
  const { data, error } = await db.from('lesson_submissions').select('files').eq('student_id', userId);
  if (error) console.error('[account deletion] homework not listed:', error.message);
  return (data ?? [])
    .flatMap((row: { files?: unknown }) => (Array.isArray(row.files) ? row.files : []))
    .map((file: { path?: unknown } | null) => String(file?.path ?? ''))
    // Stored at lesson/post/student/file. The row is written by the browser, so
    // only paths inside this person's own folder are trusted.
    .filter((path: string) => path.split('/')[2] === userId);
}

/** Removes what this person uploaded. A storage failure is logged, never blocks deletion. */
export async function removeUserFiles(db: SupabaseClient, userId: string, homework: string[] = []): Promise<void> {
  // An empty or odd id here would list, and remove, other people's files. Not
  // thrown: this runs after an account is gone, and must not fail the request.
  if (!UUID_RE.test(userId)) {
    console.error('[account deletion] no files removed, not a user id:', userId);
    return;
  }
  const remove = async (bucket: string, paths: string[]) => {
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await db.storage.from(bucket).remove(paths.slice(i, i + 100));
      if (error) throw new Error(error.message);
    }
  };
  const jobs: Array<[string, () => Promise<string[]>]> = [
    ...OWN_FOLDER_BUCKETS.map((bucket): [string, () => Promise<string[]>] => [bucket, () => filesUnder(db, bucket, userId)]),
    ['submissions', async () => homework],
  ];
  for (const [bucket, paths] of jobs) {
    try {
      await remove(bucket, await paths());
    } catch (err) {
      console.error(`[account deletion] files left in ${bucket} for ${userId}:`, err);
    }
  }
}

export async function closeAccountKeepingRecords(db: SupabaseClient, userId: string): Promise<void> {
  const must = async (step: string, run: PromiseLike<{ error: { code?: string; message: string } | null }>) => {
    const { error } = await run;
    if (error && error.code !== '42P01' && error.code !== 'PGRST205') throw new Error(`${step}: ${error.message}`);
  };

  // The one step the database can refuse goes first, while nothing is erased yet.
  await must(
    'groups',
    db.from('groups').update({ status: 'ARCHIVED', archived_at: new Date().toISOString() })
      .eq('tutor_id', userId).is('archived_at', null)
  );
  // A class set to use WhatsApp must keep a WhatsApp link, so the channel moves too.
  await must(
    'group links',
    db.from('groups').update({ meeting_link: null, whatsapp_link: null, whatsapp_url: null, primary_channel: 'native', cover_image: null })
      .eq('tutor_id', userId)
  );

  await removeUserFiles(db, userId, await homeworkFiles(db, userId));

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
    ['lesson_submissions', 'student_id'],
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
