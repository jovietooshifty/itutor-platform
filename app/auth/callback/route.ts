import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { bootstrapProfileIfMissing } from '@/lib/server/bootstrapProfileIfMissing';
import { getServiceClient } from '@/lib/supabase/server';
import {
  getAdminHomePath,
  isMarketingRole,
} from '@/lib/auth/adminAccess';
import { isSameOriginPath } from '@/lib/utils/safeRedirect';
import { adoptFinderRunFromCookie } from '@/lib/finder/adoptFromCookie';
import { welcomeFlowPathIfPending } from '@/lib/welcome/server';
import { APPLE_WEB_CLIENT_ID } from '@/lib/auth/appleClientIds';
import { storeAppleToken } from '@/lib/auth/appleTokens';
import type { User } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get('code');
  const next = requestUrl.searchParams.get('next');

  // Where the visitor was headed before they were asked to authenticate —
  // a class page from a QR code, a tutor profile, whatever. `next` was being
  // parsed here and then never used, so every OAuth sign-in landed on a
  // dashboard regardless. `redirect` is the param the login and signup pages
  // already use; `next` is still read so existing links keep working.
  //
  // Only same-origin relative paths are honoured. A protocol-relative value
  // like //evil.example would otherwise turn this into an open redirect that
  // sends a freshly-authenticated visitor off-site.
  const requestedRedirect = requestUrl.searchParams.get('redirect') ?? next;
  const safeRedirect =
    requestedRedirect && isSameOriginPath(requestedRedirect) ? requestedRedirect : null;

  /** Terminal destination: the visitor's target if we have one, else the default. */
  const finalDest = (fallback: string) => safeRedirect ?? fallback;

  /**
   * The role/profile step still has to happen first, so carry the target
   * through it rather than dropping it here.
   */
  const completeRolePath = () =>
    safeRedirect
      ? `/signup/complete-role?redirect=${encodeURIComponent(safeRedirect)}`
      : '/signup/complete-role';
  const type = requestUrl.searchParams.get('type'); // email confirmation type
  const error_code = requestUrl.searchParams.get('error_code');
  const error_description = requestUrl.searchParams.get('error_description');

  console.log('🔐 Auth callback - code:', !!code, 'type:', type, 'error_code:', error_code);
  console.log('📍 Full callback URL:', requestUrl.toString());

  // Cancelling on Apple's page is not a failure: back to log in with no message.
  // Supabase passes Apple's refusal on as `error`, with no `error_code`.
  if (requestUrl.searchParams.get('error') === 'user_cancelled_authorize') {
    const login = safeRedirect ? `/login?redirect=${encodeURIComponent(safeRedirect)}` : '/login';
    return NextResponse.redirect(new URL(login, request.url));
  }

  // Handle OAuth errors
  if (error_code) {
    console.error('❌ OAuth error:', error_code, error_description);
    return NextResponse.redirect(new URL(`/login?error=${error_code}&message=${encodeURIComponent(error_description || 'Authentication failed')}`, request.url));
  }

  // The iPhone app's Apple sheet signs in on the device, so it arrives here with
  // a session cookie and no code.
  const isNativeApple = !code && requestUrl.searchParams.get('native') === 'apple';

  if (!code && !isNativeApple) {
    console.error('❌ No code parameter in callback');
    return NextResponse.redirect(new URL('/login?error=missing_code', request.url));
  }

  const cookieStore = cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return cookieStore.get(name)?.value;
        },
        set(name: string, value: string, options: CookieOptions) {
          cookieStore.set({ name, value, ...options });
        },
        remove(name: string, options: CookieOptions) {
          cookieStore.delete({ name, ...options });
        },
      },
    }
  );

  let user: User;
  if (code) {
    // Exchange code for session
    const { data: { session }, error: sessionError } = await supabase.auth.exchangeCodeForSession(code);

    if (sessionError) {
      console.error('❌ Error exchanging code for session:', sessionError);
      return NextResponse.redirect(new URL('/login?error=oauth_failed&message=' + encodeURIComponent(sessionError.message), request.url));
    }

    if (!session) {
      console.error('❌ No session returned after code exchange');
      return NextResponse.redirect(new URL('/login?error=no_session', request.url));
    }
    user = session.user;

    // Apple's token is only handed over now; keep it for revocation on account
    // deletion. Supabase updates an identity's row on each sign-in through it, so
    // the newest updated_at says which provider this was. Not last_sign_in_at:
    // that stays at the time the identity was first linked, so a later Google
    // sign-in would be taken for Apple and Google's token stored in its place.
    const lastIdentity = [...(user.identities ?? [])].sort(
      (x, y) => Date.parse(y.updated_at ?? '') - Date.parse(x.updated_at ?? '')
    )[0];
    if (lastIdentity?.provider === 'apple' && session.provider_refresh_token) {
      await storeAppleToken(user.id, APPLE_WEB_CLIENT_ID, session.provider_refresh_token);
    }
  } else {
    const { data } = await supabase.auth.getUser();
    if (!data.user) {
      return NextResponse.redirect(new URL('/login?error=no_session', request.url));
    }
    user = data.user;
  }

  const userId = user.id;

  // ── Adopt an anonymous Finder run, BEFORE any role dispatch below ─────────
  //
  // Position matters for more than the data. The claim backfills profiles.role
  // from the run, which is what makes /api/auth/resolve-role able to answer,
  // which is what makes /signup/complete-role skip its role picker instead of
  // asking "what brings you here?" — a question this visitor already answered at
  // /start, before they had an account. Claiming after the dispatch would be
  // correct for the database and wrong for the person.
  //
  // Idempotent and silent: a missing cookie is the normal case, and a failed
  // claim leaves an unclaimed row rather than breaking sign-in.
  await adoptFinderRunFromCookie(userId);
  const userEmail = user.email;
  const oauthProvider = user.app_metadata?.provider as string | undefined;
  console.log('✅ Session established for user:', userId, 'email:', userEmail);

  // Only treat explicit email verification callbacks as email-confirmation flows.
  const isEmailConfirmationFlow = type === 'signup' || type === 'email';
  if (isEmailConfirmationFlow) {
    console.log('✅ Email confirmation detected - redirecting to role selection');
    return NextResponse.redirect(new URL(completeRolePath(), request.url));
  }

  // Check if profile exists
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, role, full_name, country, school, form_level, subjects_of_study, billing_mode, institution_id')
    .eq('id', userId)
    .single();

  console.log('👤 Profile fetch result - exists:', !!profile, 'role:', profile?.role);

  // If profile doesn't exist, create it (OAuth users)
  if (profileError && profileError.code === 'PGRST116') {
    console.log('📝 No profile found for user ID — checking by email first');

    // Check if there is already a profile with this email (existing email/password account)
    // Must use service client — the new OAuth user's session can't read another user's row
    if (userEmail) {
      const serviceClient = getServiceClient();
      const { data: existingProfileByEmail } = await serviceClient
        .from('profiles')
        .select('id, role, form_level, subjects_of_study, billing_mode')
        .eq('email', userEmail)
        .maybeSingle();

      if (existingProfileByEmail?.role) {
        console.log('✅ Found existing profile by email with role:', existingProfileByEmail.role, '— copying role to current session user');
        // Copy the role (and key fields) onto the NEW OAuth user's profile so their session works
        await bootstrapProfileIfMissing(user);
        await serviceClient
          .from('profiles')
          .update({
            role: existingProfileByEmail.role,
            form_level: existingProfileByEmail.form_level ?? null,
            subjects_of_study: existingProfileByEmail.subjects_of_study ?? null,
            billing_mode: existingProfileByEmail.billing_mode ?? null,
          })
          .eq('id', userId);

        const role = existingProfileByEmail.role as string;
        if (role === 'student') {
          return NextResponse.redirect(new URL(existingProfileByEmail.form_level ? finalDest('/student/dashboard') : completeRolePath(), request.url));
        }
        if (role === 'tutor') return NextResponse.redirect(new URL(finalDest('/tutor/dashboard'), request.url));
        if (role === 'parent') return NextResponse.redirect(new URL(finalDest('/parent/dashboard'), request.url));
        if (role === 'admin' || isMarketingRole(role)) return NextResponse.redirect(new URL(finalDest(getAdminHomePath(role)), request.url));
      }
    }

    const metadataRole = user.user_metadata?.role ?? null;
    const { error: bootstrapErr } = await bootstrapProfileIfMissing(user);
    if (bootstrapErr) {
      console.error('❌ Error creating profile:', bootstrapErr.message);
      return NextResponse.redirect(new URL('/login?error=profile_creation_failed', request.url));
    }

    if (!metadataRole && oauthProvider === 'google') {
      console.log('✅ New Google user — redirecting to role selection');
      return NextResponse.redirect(new URL(completeRolePath(), request.url));
    }

    console.log('✅ Profile created, redirecting to role selection');
    return NextResponse.redirect(new URL(completeRolePath(), request.url));
  }

  if (profileError) {
    console.error('❌ Error fetching profile:', profileError);
    return NextResponse.redirect(new URL('/login?error=profile_fetch_failed', request.url));
  }

  // Profile exists - determine where to redirect
  if (profile) {
    const role = profile.role;
    console.log('🔀 Determining redirect for role:', role);

    // If role is null, profile is incomplete
    if (!role) {
      // For Google users, check if there's another profile with the same email that has a role
      // (handles case where the same person has both email/password and Google accounts)
      if ((oauthProvider === 'google' || oauthProvider === 'apple') && userEmail) {
        const serviceClient = getServiceClient();
        const { data: emailProfile } = await serviceClient
          .from('profiles')
          .select('role, form_level, subjects_of_study, billing_mode')
          .eq('email', userEmail)
          .neq('id', userId)
          .maybeSingle();

        if (emailProfile?.role) {
          console.log('✅ Found role via email match on linked account:', emailProfile.role);
          await serviceClient.from('profiles').update({
            role: emailProfile.role,
            form_level: emailProfile.form_level ?? null,
            subjects_of_study: emailProfile.subjects_of_study ?? null,
            billing_mode: emailProfile.billing_mode ?? null,
          }).eq('id', userId);

          const r = emailProfile.role as string;
          if (r === 'student') {
            return NextResponse.redirect(new URL(emailProfile.form_level ? finalDest('/student/dashboard') : completeRolePath(), request.url));
          }
          if (r === 'tutor') return NextResponse.redirect(new URL(finalDest('/tutor/dashboard'), request.url));
          if (r === 'parent') return NextResponse.redirect(new URL(finalDest('/parent/dashboard'), request.url));
          if (r === 'admin' || isMarketingRole(r)) return NextResponse.redirect(new URL(finalDest(getAdminHomePath(r)), request.url));
        }
        console.log('➡️ No linked account found — redirecting to role selection');
        return NextResponse.redirect(new URL(completeRolePath(), request.url));
      }
      console.log('⚠️ No role set, checking user metadata');
      // Try to determine role from user metadata
      const metadataRole = user.user_metadata?.role;
      console.log('📋 User metadata role:', metadataRole);
      
      if (metadataRole === 'tutor') {
        console.log('➡️ Redirecting to tutor role completion');
        return NextResponse.redirect(new URL(completeRolePath(), request.url));
      }
      if (metadataRole === 'parent') {
        console.log('➡️ Redirecting to parent dashboard');
        return NextResponse.redirect(new URL(finalDest('/parent/dashboard'), request.url));
      }
      if (metadataRole === 'student') {
        console.log('➡️ Redirecting to student role selection');
        return NextResponse.redirect(new URL(completeRolePath(), request.url));
      }
      console.log('➡️ Redirecting to role selection');
      return NextResponse.redirect(new URL(completeRolePath(), request.url));
    }

    // The Welcome back flow for existing users goes ahead of the year-level detour
    // below: the flow asks for the year level itself. The destination is remembered
    // and honoured when the flow ends. Null when the flag is off or anything fails.
    if (role === 'student' || role === 'parent' || role === 'tutor') {
      const welcomePath = await welcomeFlowPathIfPending(getServiceClient(), userId, safeRedirect);
      if (welcomePath) return NextResponse.redirect(new URL(welcomePath, request.url));
    }

    // Check if profile is complete based on role
    if (role === 'student') {
      if (!profile.form_level) {
        console.log('➡️ Student profile incomplete (no form_level), redirecting to complete-role');
        return NextResponse.redirect(new URL(completeRolePath(), request.url));
      }

      console.log('➡️ Redirecting to student dashboard');
      return NextResponse.redirect(new URL(finalDest('/student/dashboard'), request.url));
    } else if (role === 'parent') {
      console.log('➡️ Redirecting to parent dashboard');
      return NextResponse.redirect(new URL(finalDest('/parent/dashboard'), request.url));
    } else if (role === 'tutor') {
      console.log('➡️ Redirecting to tutor dashboard');
      return NextResponse.redirect(new URL(finalDest('/tutor/dashboard'), request.url));
    } else if (role === 'admin' || isMarketingRole(role)) {
      const adminPath = getAdminHomePath(role);
      console.log('➡️ Redirecting to admin area:', adminPath);
      return NextResponse.redirect(new URL(finalDest(adminPath), request.url));
    }

    // If role exists but didn't match any case above, send to login with error
    console.log('⚠️ Unknown role:', role, '- redirecting to login');
    return NextResponse.redirect(new URL('/login?error=unknown_role', request.url));
  }

  // Profile doesn't exist (shouldn't happen since we create it or error above)
  console.log('⚠️ Profile null - redirecting to login');
  return NextResponse.redirect(new URL('/login?error=no_profile', request.url));
}

