'use client';

// /welcome-back — host for the Welcome back flow for existing users.
//
// SCAFFOLD. It loads the plan, shows the steps still to do, and can end the flow;
// the three phases (welcome animation, the "what we need" screens, the spotlight
// tour) are built into this host one at a time. Until they are, a user with a
// REQUIRED step cannot finish here, which is why WELCOME_BACK_ENABLED stays off.
//
// Where it sends the user afterwards, in order:
//   1. the remembered `next` path (a QR code or deep link), if it is a safe path
//   2. the one-time Finder backfill, if the server says so (/api/finder/gate)
//   3. the role's home

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { safeNextAfterWelcome } from '@/lib/welcome/gate';
import type { WelcomePlan } from '@/lib/welcome/plan';

const HOME: Record<string, string> = {
  tutor: '/tutor/dashboard',
  student: '/student/dashboard',
  parent: '/parent/dashboard',
};

const STEP_LABEL: Record<string, string> = {
  full_name: 'Your full name',
  phone: 'Your phone number',
  verification: 'Verification',
  rename_class: 'Rename a class',
  school: 'Your school',
  payout_address: 'Your payout address',
  year_level: 'Your year level',
  country: 'Your country',
};

type State = { kind: 'loading' } | { kind: 'ready'; plan: WelcomePlan } | { kind: 'error' };

function WelcomeBack() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextAfterWelcome(params.get('next'));
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [finishing, setFinishing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const leave = useCallback(
    async (role: string | null) => {
      if (next) return router.replace(next);
      if (role === 'student' || role === 'parent') {
        try {
          const res = await fetch('/api/finder/gate', { cache: 'no-store' });
          const json = res.ok ? ((await res.json()) as { prompt?: boolean }) : null;
          if (json?.prompt === true) return router.replace('/find?trigger=login_backfill');
        } catch {
          /* fall through to Home */
        }
      }
      router.replace((role && HOME[role]) || '/');
    },
    [next, router]
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/welcome-back', { cache: 'no-store' });
        const json = res.ok ? ((await res.json()) as { pending?: boolean; plan?: WelcomePlan }) : null;
        if (cancelled) return;
        if (json?.pending && json.plan) return setState({ kind: 'ready', plan: json.plan });
        // Not pending (done, flag off, signed out, or a failure): never trap anyone here.
        setState({ kind: 'error' });
        router.replace(next ?? '/');
      } catch {
        if (!cancelled) {
          setState({ kind: 'error' });
          router.replace(next ?? '/');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [next, router]);

  const finish = async (plan: WelcomePlan) => {
    setFinishing(true);
    setMessage(null);
    try {
      const res = await fetch('/api/welcome-back', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ complete: true }),
      });
      if (!res.ok) {
        setMessage(res.status === 409 ? 'A few things are still needed first.' : 'Something went wrong. Please try again.');
        setFinishing(false);
        return;
      }
      await leave(plan.role);
    } catch {
      setMessage('Something went wrong. Please try again.');
      setFinishing(false);
    }
  };

  if (state.kind !== 'ready') {
    return (
      <main className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="inline-block animate-spin rounded-full h-10 w-10 border-b-2 border-itutor-green" aria-label="Loading" />
      </main>
    );
  }

  const { plan } = state;
  const requiredLeft = plan.steps.some((s) => s.required);

  return (
    <main className="min-h-screen flex items-center justify-center bg-gray-50 px-6">
      <div className="w-full max-w-md text-center">
        <h1 className="text-2xl font-semibold text-gray-900">
          Welcome back{plan.greetingName ? `, ${plan.greetingName}` : ''}
        </h1>
        <p className="mt-2 text-gray-600">A lot has changed since you were gone.</p>

        {plan.steps.length > 0 && (
          <ul className="mt-6 space-y-2 text-left">
            {plan.steps.map((s) => (
              <li key={s.id} className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-gray-800">
                {STEP_LABEL[s.id] ?? s.id}
                {s.required ? '' : ' (optional)'}
              </li>
            ))}
          </ul>
        )}

        {message && <p className="mt-4 text-sm text-red-600">{message}</p>}

        <button
          type="button"
          disabled={finishing || requiredLeft}
          onClick={() => finish(plan)}
          className="mt-8 w-full rounded-xl bg-itutor-green px-4 py-3 font-medium text-white disabled:opacity-50"
        >
          {finishing ? 'One moment' : 'Continue'}
        </button>
      </div>
    </main>
  );
}

export default function WelcomeBackPage() {
  return (
    <Suspense fallback={null}>
      <WelcomeBack />
    </Suspense>
  );
}
