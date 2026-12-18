'use client';

// /welcome-back — host for the Welcome back flow for existing users.
//
// Loads the plan and hands it to <WelcomeBackFlow>. Anyone who is not pending (done,
// flag off, signed out, or any failure) is sent on at once and never trapped here.
//
// Where the flow sends the user afterwards, in order:
//   1. the remembered `next` path (a QR code or deep link), if it is a safe path
//   2. the one-time Finder backfill, if the server says so (/api/finder/gate)
//   3. the role's home

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import WelcomeBackFlow from '@/components/welcome/WelcomeBackFlow';
import { safeNextAfterWelcome } from '@/lib/welcome/gate';
import type { WelcomePlan } from '@/lib/welcome/plan';

function WelcomeBack() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextAfterWelcome(params.get('next'));
  const [plan, setPlan] = useState<WelcomePlan | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/welcome-back', { cache: 'no-store' });
        const json = res.ok ? ((await res.json()) as { pending?: boolean; plan?: WelcomePlan }) : null;
        if (cancelled) return;
        if (json?.pending && json.plan) return setPlan(json.plan);
        router.replace(next ?? '/');
      } catch {
        if (!cancelled) router.replace(next ?? '/');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [next, router]);

  if (!plan) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="inline-block animate-spin rounded-full h-10 w-10 border-b-2 border-itutor-green" aria-label="Loading" />
      </main>
    );
  }
  return <WelcomeBackFlow initialPlan={plan} next={next} />;
}

export default function WelcomeBackPage() {
  return (
    <Suspense fallback={null}>
      <WelcomeBack />
    </Suspense>
  );
}
