'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { isNativeApp } from '@/lib/native/platform';
import { startNativeOAuth } from '@/lib/native/oauth';
import { useIsIOSApp } from '@/lib/native/useIsIOSApp';

type Provider = 'google' | 'apple' | 'facebook';

interface SocialLoginButtonProps {
  provider: Provider;
  redirectTo?: string;
  mode?: 'login' | 'signup';
}

const providerConfig = {
  google: {
    name: 'Google',
    bgColor: 'bg-white hover:bg-gray-50',
    textColor: 'text-gray-700',
    borderColor: 'border-gray-300',
    icon: (
      <svg className="w-5 h-5" viewBox="0 0 24 24">
        <path
          fill="#4285F4"
          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
        />
        <path
          fill="#34A853"
          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        />
        <path
          fill="#FBBC05"
          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
        />
        <path
          fill="#EA4335"
          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
        />
      </svg>
    ),
  },
  apple: {
    name: 'Apple',
    bgColor: 'bg-black hover:bg-gray-900',
    textColor: 'text-white',
    borderColor: 'border-black',
    icon: (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
        <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09l.01-.01zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
      </svg>
    ),
  },
  facebook: {
    name: 'Facebook',
    bgColor: 'bg-[#1877F2] hover:bg-[#166FE5]',
    textColor: 'text-white',
    borderColor: 'border-[#1877F2]',
    icon: (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
        <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
      </svg>
    ),
  },
};

export default function SocialLoginButton({
  provider,
  redirectTo,
  mode = 'login',
}: SocialLoginButtonProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const isIOS = useIsIOSApp();
  const config = providerConfig[provider];
  const actionText = 'Continue';

  const handleSocialLogin = async () => {
    try {
      setLoading(true);
      setError('');

      // In the native shell the provider page must open in the system browser
      // (Google rejects embedded WebViews), and the session comes back through
      // com.myitutor.app://auth/callback.
      if (isNativeApp() && (provider === 'google' || provider === 'apple')) {
        await startNativeOAuth(provider, redirectTo);
        setLoading(false);
        return;
      }

      // Build redirect URL
      const redirectUrl = redirectTo
        ? (redirectTo.startsWith('http') ? redirectTo : `${window.location.origin}${redirectTo}`)
        : `${window.location.origin}/auth/callback`;

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: provider,
        options: {
          redirectTo: redirectUrl,
          queryParams: {
            access_type: 'offline',
            prompt: 'consent',
          },
        },
      });

      if (error) {
        throw error;
      }

      // Browser will redirect to OAuth provider, no need to do anything else here
    } catch (err) {
      console.error(`${provider} OAuth error:`, err);
      setError(`Failed to connect with ${config.name}. Please try again.`);
      setLoading(false);
    }
  };

  // The iPhone app signs in with email and password only (App Store 4.8).
  if (isIOS) return null;

  return (
    <div className="w-full">
      <button
        type="button"
        onClick={handleSocialLogin}
        disabled={loading}
        className={`
          w-full flex items-center justify-center gap-3 px-4 py-3 
          ${config.bgColor} ${config.textColor} 
          border-2 ${config.borderColor} rounded-lg 
          font-semibold transition-all duration-300 
          shadow-md hover:shadow-lg
          disabled:opacity-50 disabled:cursor-not-allowed
          ${loading ? 'opacity-50' : ''}
        `}
      >
        {loading ? (
          <>
            <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-current"></div>
            <span>Connecting...</span>
          </>
        ) : (
          <>
            {config.icon}
            <span>{actionText} with {config.name}</span>
          </>
        )}
      </button>

      {error && (
        <p className="mt-2 text-sm text-red-500 text-center">{error}</p>
      )}
    </div>
  );
}




