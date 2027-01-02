'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { isAndroidApp, isNativeApp } from '@/lib/native/platform';
import { startNativeOAuth } from '@/lib/native/oauth';
import { hasNativeAppleSignIn, signInWithAppleSheet } from '@/lib/native/appleSignIn';

/** Off until the Apple provider is configured in Supabase. */
const ENABLED = process.env.NEXT_PUBLIC_APPLE_SIGN_IN_ENABLED === 'true';

/**
 * Sign in with Apple, shown under every Google button on the website and in the
 * iPhone app (App Store guideline 4.8). Not shown in the Android app. The iPhone
 * app uses Apple's own sheet; older builds without it use the browser.
 */
export function useAppleSignIn(redirect?: string | null) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // After mount: the server cannot know it is rendering for the Android app.
  useEffect(() => setShow(ENABLED && !isAndroidApp()), []);

  const signIn = async () => {
    setBusy(true);
    setError('');
    try {
      const path = redirect || undefined;
      const callback = path?.startsWith('/auth/callback')
        ? path
        : `/auth/callback${path ? `?redirect=${encodeURIComponent(path)}` : ''}`;
      if (hasNativeAppleSignIn()) {
        if (!(await signInWithAppleSheet())) {
          setBusy(false);
          return;
        }
        // Same route as every other sign-in: profile setup and role redirect.
        window.location.assign(`${callback}${callback.includes('?') ? '&' : '?'}native=apple`);
        return;
      }
      if (isNativeApp()) {
        await startNativeOAuth('apple', path);
        setBusy(false);
        return;
      }
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'apple',
        options: { redirectTo: `${window.location.origin}${callback}` },
      });
      if (oauthError) throw oauthError;
    } catch {
      setError('Could not reach Apple. Try again.');
      setBusy(false);
    }
  };

  return { show, busy, error, signIn };
}

export function AppleLogo() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09l.01-.01zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
    </svg>
  );
}

export default function AppleButton({ redirect }: { redirect?: string | null }) {
  const { show, busy, error, signIn } = useAppleSignIn(redirect);
  if (!show) return null;

  return (
    <div className="mt-3 w-full">
      <button
        type="button"
        onClick={signIn}
        disabled={busy}
        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-black px-4 py-3 text-[15px] font-semibold text-white disabled:opacity-60"
      >
        <AppleLogo />
        {busy ? 'Connecting…' : 'Continue with Apple'}
      </button>
      {error && <p className="mt-1 text-center text-[13px] text-red-600">{error}</p>}
    </div>
  );
}
