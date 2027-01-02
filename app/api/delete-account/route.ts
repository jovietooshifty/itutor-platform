import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { removeCustomer } from '@/lib/customerio/sync';
import { revokeAppleTokens } from '@/lib/auth/appleTokens';
import { hasMoneyRecords, CHECK_FAILED_MESSAGE } from '@/lib/account/moneyRecords';
import { closeAccountKeepingRecords, homeworkFiles, outstandingObligation, removeUserFiles } from '@/lib/account/closeAccount';
import { cleanupVerificationDataForAccountDeletion } from '@/lib/verificationV2/accountDeletion';

export const dynamic = 'force-dynamic';

export async function DELETE() {
  try {
    const cookieStore = cookies();
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          get(name: string) {
            return cookieStore.get(name)?.value;
          },
        },
      }
    );

    // Get current user
    const { data: { user }, error: userError } = await supabase.auth.getUser();

    if (userError || !user) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // Check if service role key exists
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      console.error('SUPABASE_SERVICE_ROLE_KEY not found in environment');
      return NextResponse.json(
        { error: 'Server configuration error: Missing service role key' },
        { status: 500 }
      );
    }

    // Use service role client to bypass RLS
    const supabaseAdmin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      }
    );

    // Accounts with money records are emptied rather than removed, so the
    // records survive. Nothing is touched until we know which case this is.
    let keepRecords = false;
    try {
      keepRecords = await hasMoneyRecords(supabaseAdmin, user.id);
      if (keepRecords) {
        const reason = await outstandingObligation(supabaseAdmin, user.id);
        if (reason) return NextResponse.json({ error: reason }, { status: 409 });
      }
    } catch (checkError) {
      console.error('Delete account records check failed:', checkError);
      return NextResponse.json({ error: CHECK_FAILED_MESSAGE }, { status: 500 });
    }

    if (keepRecords) {
      try {
        await closeAccountKeepingRecords(supabaseAdmin, user.id);
      } catch (closeError) {
        console.error('Closing account with records failed:', closeError);
        return NextResponse.json(
          { error: 'We could not finish deleting your account. Try again, or email support@myitutor.com.' },
          { status: 500 }
        );
      }
      await supabase.auth.signOut();
      return NextResponse.json({ success: true });
    }

    const homework = await homeworkFiles(supabaseAdmin, user.id);

    // Delete related data first (to respect foreign keys)
    // Using admin client to bypass RLS
    try {
      // Enrolments only reach here with no paid history; unpaid checkout rows
      // go with them by cascade.
      await supabaseAdmin.from('group_enrollments').delete().eq('student_id', user.id);

      // ── Standard user data ───────────────────────────────────────────────────
      await supabaseAdmin.from('booking_messages').delete().eq('sender_id', user.id);
      await supabaseAdmin.from('ratings').delete().eq('tutor_id', user.id);
      await supabaseAdmin.from('ratings').delete().eq('student_id', user.id);
      await supabaseAdmin.from('sessions').delete().eq('tutor_id', user.id);
      await supabaseAdmin.from('sessions').delete().eq('student_id', user.id);
      await supabaseAdmin.from('bookings').delete().eq('tutor_id', user.id);
      await supabaseAdmin.from('bookings').delete().eq('student_id', user.id);
      await supabaseAdmin.from('tutor_subjects').delete().eq('tutor_id', user.id);
      await supabaseAdmin.from('user_subjects').delete().eq('user_id', user.id);
      await supabaseAdmin.from('notifications').delete().eq('user_id', user.id);
      await supabaseAdmin.from('messages').delete().eq('sender_id', user.id);
      // messages has no receiver_id; the user's conversations (and every message
      // in them) go with the profile via ON DELETE CASCADE.
      await supabaseAdmin.from('parent_child_links').delete().eq('parent_id', user.id);
      await supabaseAdmin.from('parent_child_links').delete().eq('child_id', user.id);
      // ── Tutor-specific data ──────────────────────────────────────────────────
      await supabaseAdmin.from('tutor_availability_rules').delete().eq('tutor_id', user.id);
      await supabaseAdmin.from('tutor_video_provider_connections').delete().eq('tutor_id', user.id);
      await supabaseAdmin.from('tutor_payout_accounts').delete().eq('tutor_id', user.id);
      await supabaseAdmin.from('tutor_verification').delete().eq('tutor_id', user.id);
      await supabaseAdmin.from('group_members').delete().eq('user_id', user.id);
      await supabaseAdmin.from('group_reviews').delete().eq('tutor_id', user.id);
      await supabaseAdmin.from('group_reviews').delete().eq('student_id', user.id);
      await supabaseAdmin.from('fcm_tokens').delete().eq('user_id', user.id);
    } catch (relatedError) {
      console.error('Error deleting related data:', relatedError);
      // Continue anyway - profile deletion might still work
    }

    // Verification files and the Stripe Identity session, deleted while the ids that
    // locate them still exist. Never throws and gives up after a time limit, so
    // it cannot block or break the deletion below.
    await cleanupVerificationDataForAccountDeletion(user.id).catch((e) =>
      console.error('Verification cleanup failed (account deletion continues):', e)
    );

    // Remove the Customer.io profile before the local row goes, so a failure is
    // still attributable to a user we can look up. Left behind, the profile
    // would keep receiving campaign email after the account was closed.
    //
    // Deliberately not fatal: Customer.io being unreachable must not stop
    // someone deleting their account. It retries internally, and logs the id on
    // failure — a residual profile then needs removing by hand.
    await removeCustomer(user.id);

    // Delete user profile
    const { error: deleteError } = await supabaseAdmin
      .from('profiles')
      .delete()
      .eq('id', user.id);

    if (deleteError) {
      console.error('Error deleting profile:', deleteError);
      return NextResponse.json(
        { error: 'Failed to delete profile data: ' + deleteError.message },
        { status: 500 }
      );
    }

    await removeUserFiles(supabaseAdmin, user.id, homework);

    // Withdraw Sign in with Apple while the stored token still exists. Never throws.
    await revokeAppleTokens(user.id);

    // Delete auth user
    const { error: authDeleteError } = await supabaseAdmin.auth.admin.deleteUser(user.id);

    if (authDeleteError) {
      console.error('Error deleting auth user:', authDeleteError);
      // Profile already deleted, continue anyway
    }

    // Sign out the user
    await supabase.auth.signOut();

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete account error:', error);
    return NextResponse.json(
      { error: 'An unexpected error occurred: ' + (error instanceof Error ? error.message : 'Unknown error') },
      { status: 500 }
    );
  }
}
