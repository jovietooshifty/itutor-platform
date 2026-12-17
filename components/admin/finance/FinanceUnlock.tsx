'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import DashboardLayout from '@/components/DashboardLayout';

/** Shown by the server-side gate when finance is locked or not set up. */
export default function FinanceUnlock({
  mode,
}: {
  mode: 'locked' | 'not_configured' | 'forbidden';
}) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/finance/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body?.error || 'Could not unlock');
        setBusy(false);
        return;
      }
      setPassword('');
      router.refresh();
    } catch {
      setError('Network error');
      setBusy(false);
    }
  }

  return (
    <DashboardLayout role="admin" userName="Admin">
      <div className="mx-auto mt-10 max-w-md">
        <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="bg-fin-navy px-6 py-5 text-white">
            <div className="flex items-center gap-2">
              <svg className="h-5 w-5 text-fin-green" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                <rect x="5" y="11" width="14" height="10" rx="2" strokeWidth="1.8" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
              <h1 className="text-lg font-semibold">Finance (new) is locked</h1>
            </div>
            <p className="mt-1 text-sm text-white/70">Enter the finance password. Unlock lasts 12 hours.</p>
          </div>

          <div className="px-6 py-5">
            {mode === 'forbidden' && (
              <p className="text-sm text-gray-700">Only admin accounts can open Finance (new).</p>
            )}
            {mode === 'not_configured' && (
              <p className="text-sm text-gray-700">
                The finance password has not been set on this server. Add <code className="rounded bg-gray-100 px-1">FINANCE_ADMIN_PASSWORD_HASH</code>{' '}
                (create it with <code className="rounded bg-gray-100 px-1">node scripts/finance-password-hash.mjs</code>) and redeploy.
              </p>
            )}
            {mode === 'locked' && (
              <form onSubmit={submit} className="space-y-4">
                <label className="block">
                  <span className="text-sm font-medium text-gray-700">Finance password</span>
                  <input
                    type="password"
                    autoComplete="current-password"
                    autoFocus
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900 focus:border-fin-green focus:outline-none focus:ring-2 focus:ring-fin-green/30"
                  />
                </label>
                {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
                <button
                  type="submit"
                  disabled={busy || !password}
                  className="w-full rounded-lg bg-fin-green px-4 py-2 font-semibold text-fin-navy hover:brightness-95 disabled:opacity-50"
                >
                  {busy ? 'Checking…' : 'Unlock finance'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
