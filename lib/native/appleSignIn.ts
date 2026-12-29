import { Capacitor } from '@capacitor/core';
import { AppleSignIn, SignInScope } from '@capawesome/capacitor-apple-sign-in';
import { supabase } from '@/lib/supabase/client';
import { isIOSApp } from '@/lib/native/platform';

/** False on the website, and in iPhone builds made before the plugin was added. */
export function hasNativeAppleSignIn(): boolean {
  return isIOSApp() && Capacitor.isPluginAvailable('AppleSignIn');
}

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Shows Apple's own sign-in sheet and starts a Supabase session from it.
 * Returns false if the person closed the sheet.
 */
export async function signInWithAppleSheet(): Promise<boolean> {
  // Apple gets the hash; Supabase gets the original and checks they match.
  const nonce = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const hashed = toHex(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce)))
  );

  let result;
  try {
    result = await AppleSignIn.signIn({
      scopes: [SignInScope.Email, SignInScope.FullName],
      nonce: hashed,
    });
  } catch (e) {
    if ((e as { code?: string }).code === 'SIGN_IN_CANCELED') return false;
    throw e;
  }

  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: 'apple',
    token: result.idToken,
    nonce,
  });
  if (error) throw error;

  // Apple gives the name only the first time, and never inside the token.
  const name = [result.givenName, result.familyName].filter(Boolean).join(' ');
  if (name && data.user && !data.user.user_metadata?.full_name) {
    await saveName(data.user.id, data.user.email, name);
  }

  await sendCode(result.authorizationCode);
  return true;
}

async function saveName(userId: string, email: string | undefined, name: string) {
  await supabase.auth.updateUser({ data: { full_name: name } });
  // A profile may already exist with a placeholder name. Never replace a real one.
  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name')
    .eq('id', userId)
    .maybeSingle();
  if (profile && (!profile.full_name || profile.full_name === email?.split('@')[0])) {
    await supabase.from('profiles').update({ full_name: name, display_name: name }).eq('id', userId);
  }
}

/** Lets the server keep a token to revoke on account deletion. Never blocks sign-in. */
async function sendCode(authorizationCode: string) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 6000);
  try {
    await fetch('/api/auth/apple/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authorizationCode }),
      signal: abort.signal,
    });
  } catch {
    // Signed in all the same.
  } finally {
    clearTimeout(timer);
  }
}
