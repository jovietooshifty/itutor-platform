'use client';

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';
import {
  MARKETING_HOME_PATH,
  getAdminHomePath,
  isMarketingAdminPath,
  isMarketingRole,
} from '@/lib/auth/adminAccess';
import { fetchWelcomePending, shouldAskWelcomeRoute, welcomeFlowUrl } from '@/lib/welcome/gate';

/**
 * Auth provider that checks for existing session on mount
 * and handles auto-login from localStorage/sessionStorage
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    // Check for existing session on mount
    const checkSession = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        
        if (session) {
          const { data: profile } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', session.user.id)
            .maybeSingle();

          // The marketing role lives in its own corner of /admin. The server
          // enforces this (app/admin/layout.tsx + every API); this only saves
          // a round trip. Password recovery is left alone.
          if (
            isMarketingRole(profile?.role) &&
            !isMarketingAdminPath(pathname) &&
            pathname !== '/reset-password'
          ) {
            router.replace(MARKETING_HOME_PATH);
            return;
          }

          // Welcome back flow for existing users. A tutor, student or parent whose
          // welcome_back_version is behind is sent to the flow, remembering where they
          // were going. Only asked when the profile itself says they are behind, and
          // the server answers (WELCOME_BACK_ENABLED never reaches the browser). It
          // fails OPEN: a slow or broken answer lets the user through. Pages the flow
          // hands off to, and every sign-in and sign-up page, are exempt (lib/welcome/gate).
          if (shouldAskWelcomeRoute(profile, pathname) && (await fetchWelcomePending())) {
            router.replace(welcomeFlowUrl(window.location.pathname + window.location.search));
            return;
          }

          // User has valid session - check which page they're on
          const publicPages = ['/login', '/forgot-password', '/reset-password'];
          const isPublicAuthPage = publicPages.includes(pathname) || pathname.startsWith('/verify-');
          const isResetPasswordPage = pathname === '/reset-password';
          // Never interrupt the signup or complete-role flows — they manage their own navigation
          const isSignupFlow = pathname.startsWith('/signup');
          
          // Keep users on reset-password so they can complete recovery flow.
          if (isResetPasswordPage || isSignupFlow) {
            setLoading(false);
            return;
          }

          // If user is on home page or other public auth pages, redirect to dashboard
          if (pathname === '/' || isPublicAuthPage) {
            if (profile) {
              // Keep loading state active during redirect to prevent flash
              if (profile.role === 'admin' || isMarketingRole(profile.role)) {
                router.replace(getAdminHomePath(profile.role));
                return; // Don't set loading to false - let the redirect happen
              } else if (profile.is_reviewer) {
                router.replace('/reviewer/dashboard');
                return;
              } else if (profile.role === 'tutor') {
                router.replace('/tutor/dashboard');
                return;
              } else if (profile.role === 'student') {
                router.replace('/student/dashboard');
                return;
              } else if (profile.role === 'parent') {
                // Parent accounts not yet live — let them stay on home/public pages
                // The middleware handles /parent/* routes. No forced redirect here.
                setLoading(false);
                return;
              }
            }
          }
          // Otherwise, user is already on an authenticated page, let them stay
        }
        
        // Only set loading to false if we didn't redirect
        setLoading(false);
      } catch (error) {
        const isAbort =
          error instanceof Error &&
          (error.name === 'AbortError' || error.message.includes('signal is aborted'));
        if (!isAbort) {
          console.error('Error checking session:', error);
        }
        setLoading(false);
      }
    };

    checkSession();

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        setLoading(false);
      } else if (event === 'SIGNED_IN' && session) {
        setLoading(false);
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [pathname, router]);

  // Show loading spinner while checking session (prevents flash of landing page)
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="inline-block animate-spin rounded-full h-12 w-12 border-b-2 border-itutor-green"></div>
          <p className="mt-4 text-gray-600">Loading...</p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
