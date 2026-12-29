'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';

/**
 * Apple's web sign-in does not give Supabase the person's name, so ask for it
 * once before the role step. Everyone else passes straight through.
 */
export default function AppleNameGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<'checking' | 'ask' | 'pass'>('checking');
  const [userId, setUserId] = useState('');
  const [relay, setRelay] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    supabase.auth
      .getUser()
      .then(({ data: { user } }) => {
        if (!user || user.app_metadata?.provider !== 'apple' || user.user_metadata?.full_name) {
          setState('pass');
          return;
        }
        setUserId(user.id);
        setRelay(/@(privaterelay\.appleid\.com|private\.icloud\.com)$/i.test(user.email ?? ''));
        setState('ask');
      })
      .catch(() => setState('pass'));
  }, []);

  if (state === 'checking') return null;
  if (state === 'pass') return <>{children}</>;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const fullName = name.trim();
    if (!fullName) return;
    setBusy(true);
    setError('');
    const { error: profileError } = await supabase
      .from('profiles')
      .update({ full_name: fullName, display_name: fullName })
      .eq('id', userId);
    const { error: authError } = profileError
      ? { error: profileError }
      : await supabase.auth.updateUser({ data: { full_name: fullName } });
    if (authError) {
      setError('Could not save your name. Try again.');
      setBusy(false);
      return;
    }
    setState('pass');
  };

  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-white px-5 text-gray-900">
      <form onSubmit={save} className="w-full max-w-sm space-y-4">
        <h1 className="text-2xl font-bold">What&apos;s your name?</h1>
        {relay && (
          <p className="rounded-lg bg-gray-100 px-3 py-2 text-sm">
            Already have an iTutor account?{' '}
            <button
              type="button"
              className="font-semibold underline"
              onClick={async () => {
                await supabase.auth.signOut();
                window.location.replace('/login');
              }}
            >
              Sign in the way you did before.
            </button>
          </p>
        )}
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
          aria-label="Full name"
          placeholder="Full name"
          required
          className="w-full rounded-lg border border-gray-300 px-3 py-3"
        />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={busy} className="w-full rounded-lg bg-black py-3 font-semibold text-white disabled:opacity-60">
          {busy ? 'Saving…' : 'Continue'}
        </button>
      </form>
    </main>
  );
}
