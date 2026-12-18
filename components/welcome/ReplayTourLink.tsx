'use client';

/**
 * "Replay tour" in Settings: starts the Phase 3 tour again for this role.
 *
 * Hidden unless NEXT_PUBLIC_WELCOME_BACK_ENABLED is exactly 'true', the browser-side
 * twin of the server flag WELCOME_BACK_ENABLED, so the tour cannot be reached before
 * launch. Set both together.
 */

import { useRouter } from 'next/navigation';
import { startTour } from '@/lib/welcome/tour';
import type { WelcomeRole } from '@/lib/welcome/version';

export default function ReplayTourLink({ role }: { role: WelcomeRole }) {
  const router = useRouter();
  if (process.env.NEXT_PUBLIC_WELCOME_BACK_ENABLED !== 'true') return null;
  return (
    <button
      type="button"
      onClick={() => {
        const first = startTour(window.sessionStorage, role);
        if (first) router.push(first);
      }}
      className="flex min-h-[44px] w-fit items-center border-0 bg-transparent p-0 font-body text-[14px] font-extrabold text-ink underline cursor-pointer"
    >
      Replay tour
    </button>
  );
}
