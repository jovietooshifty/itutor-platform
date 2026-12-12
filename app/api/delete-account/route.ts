import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { removeCustomer } from '@/lib/customerio/sync';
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

    // Delete related data first (to respect foreign keys)
    // Using admin client to bypass RLS
    try {
      // ── Subscription data (must be cleared before profile cascade) ──────────
      // 1. Fetch student's enrollment IDs so we can clean their dependencies
      const { data: enrollments } = await supabaseAdmin
        .from('group_enrollments')
        .select('id')
        .eq('student_id', user.id);
      const enrollmentIds = (enrollments ?? []).map((e: any) => e.id);

      if (enrollmentIds.length > 0) {
        // 2. Fetch subscription_payment IDs for those enrollments
        const { data: subPayments } = await supabaseAdmin
          .from('subscription_payments')
          .select('id')
          .in('enrollment_id', enrollmentIds);
        const subPaymentIds = (subPayments ?? []).map((p: any) => p.id);

        // 3. Delete payout_ledger rows that reference those subscription payments
        if (subPaymentIds.length > 0) {
          await supabaseAdmin
            .from('payout_ledger')
            .delete()
            .in('subscription_payment_id', subPaymentIds);
        }

        // 4. Delete credit refund liabilities for this student
        await supabaseAdmin
          .from('credit_refund_liabilities')
          .delete()
          .eq('student_id', user.id);

        // 5. Delete subscription refund requests for these enrollments
        await supabaseAdmin
          .from('subscription_refund_requests')
          .delete()
          .in('enrollment_id', enrollmentIds);

        // 6. Delete the subscription payments
        await supabaseAdmin
          .from('subscription_payments')
          .delete()
          .in('enrollment_id', enrollmentIds);

        // 7. Now safe to delete enrollments
        await supabaseAdmin
          .from('group_enrollments')
          .delete()
          .eq('student_id', user.id);
      }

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
      await supabaseAdmin.from('tutor_earnings').delete().eq('tutor_id', user.id);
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
