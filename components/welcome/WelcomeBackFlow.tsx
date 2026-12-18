'use client';

/**
 * The Welcome back flow, as the user sees it: the welcome moment, then the screens
 * for what we are missing, then (soon) the tour of what changed.
 *
 * The plan comes from /api/welcome-back and lists only the steps this user still
 * has. Each answer is saved when they tap Next, so leaving halfway keeps what was
 * done and the flow resumes at the next missing step on the next visit.
 *
 * Phase 1 is placeholder motion for now (components/welcome/WelcomeIntro.tsx), and Phase 3 is not built yet; the host
 * ends the flow after the last screen.
 */

import { useCallback, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AuthAlert, AuthFrame, AuthMain, Wordmark } from '@/components/auth/v2/AuthKit';
import type { WelcomePlan, WelcomeStep } from '@/lib/welcome/plan';
import WelcomeIntro from './WelcomeIntro';
import { startTour } from '@/lib/welcome/tour';
import {
  CountryScreen,
  FullNameScreen,
  PayoutAddressScreen,
  PhoneScreen,
  readSkipped,
  RenameClassScreen,
  rememberSkipped,
  SchoolScreen,
  VerificationScreen,
  YearLevelScreen,
  type StepProps,
} from './WelcomeSteps';

const HOME: Record<string, string> = {
  tutor: '/tutor/dashboard',
  student: '/student/dashboard',
  parent: '/parent/dashboard',
};

/** Steps still to show: an optional step skipped or handed off in this tab is not asked again. */
function stepsToShow(plan: WelcomePlan): WelcomeStep[] {
  const skipped = new Set(readSkipped());
  return plan.steps.filter((s) => s.required || !skipped.has(s.id));
}

function renderStep(step: WelcomeStep, plan: WelcomePlan, props: StepProps) {
  switch (step.id) {
    case 'full_name':
      return <FullNameScreen {...props} />;
    case 'phone':
      return <PhoneScreen {...props} />;
    case 'verification':
      return <VerificationScreen {...props} />;
    case 'rename_class':
      return <RenameClassScreen {...props} />;
    case 'school':
      return <SchoolScreen {...props} role={plan.role} />;
    case 'payout_address':
      return <PayoutAddressScreen {...props} />;
    case 'year_level':
      return <YearLevelScreen {...props} />;
    case 'country':
      return <CountryScreen {...props} />;
    default:
      return null;
  }
}

export default function WelcomeBackFlow({ initialPlan, next }: { initialPlan: WelcomePlan; next: string | null }) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const [plan, setPlan] = useState(initialPlan);
  const [phase, setPhase] = useState<'welcome' | 'steps'>('welcome');
  const [steps, setSteps] = useState<WelcomeStep[]>(() => stepsToShow(initialPlan));
  const [index, setIndex] = useState(0);
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Where to go when the flow ends: the remembered path, else the Finder backfill, else Home. */
  const leave = useCallback(async () => {
    if (next) return router.replace(next);
    // The tour is armed before anything else and only draws on the app's own pages
    // (NewUiShell), so after the one-time Finder the user meets it on their first page.
    // A deep link the user came for skips it; Settings has "Replay tour".
    const verification = plan.steps.find((s) => s.id === 'verification');
    const first = startTour(window.sessionStorage, plan.role, {
      reverify: verification?.verificationStatus === 'REVERIFICATION_REQUIRED',
    });
    if (plan.role === 'student' || plan.role === 'parent') {
      try {
        const res = await fetch('/api/finder/gate', { cache: 'no-store' });
        const json = res.ok ? ((await res.json()) as { prompt?: boolean }) : null;
        if (json?.prompt === true) return router.replace('/find?trigger=login_backfill');
      } catch {
        /* fall through to Home */
      }
    }
    router.replace(first ?? HOME[plan.role] ?? '/');
  }, [next, plan, router]);

  /** The server decides whether the flow is really finished. */
  const finish = useCallback(async () => {
    setFinishing(true);
    setError(null);
    try {
      const res = await fetch('/api/welcome-back', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ complete: true }),
      });
      if (res.ok) return leave();
      if (res.status === 409) {
        // Something required is still missing: start again from what the server sees.
        const again = await fetch('/api/welcome-back', { cache: 'no-store' });
        const json = again.ok ? ((await again.json()) as { pending?: boolean; plan?: WelcomePlan }) : null;
        if (json?.pending && json.plan) {
          setPlan(json.plan);
          setSteps(json.plan.steps);
          setIndex(0);
          setPhase('steps');
          setFinishing(false);
          return;
        }
        return leave();
      }
      setError('Something went wrong. Please try again.');
    } catch {
      setError('Something went wrong. Check your connection and try again.');
    }
    setFinishing(false);
  }, [leave]);

  const advance = useCallback(() => {
    if (index + 1 < steps.length) setIndex(index + 1);
    else void finish();
  }, [finish, index, steps.length]);

  const current = phase === 'steps' ? steps[index] : null;
  const progress = useMemo(() => (steps.length ? Math.round((index / steps.length) * 100) : 0), [index, steps.length]);

  const startSteps = () => {
    if (steps.length === 0) void finish();
    else setPhase('steps');
  };

  const slide = reduce
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : { initial: { opacity: 0, x: 28 }, animate: { opacity: 1, x: 0 }, exit: { opacity: 0, x: -28 } };

  return (
    <AuthFrame>
      <div className="flex h-[60px] shrink-0 items-center justify-between px-5">
        <Wordmark />
      </div>
      {phase === 'steps' && steps.length > 0 ? (
        <div className="mx-5 mb-2 h-2 overflow-hidden rounded-full bg-surface-sunken" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-brand transition-[width] duration-300" style={{ width: `${Math.max(progress, 6)}%` }} />
        </div>
      ) : null}
      <AuthMain>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={phase === 'welcome' ? 'welcome' : `step-${current?.id ?? 'none'}-${index}`}
            {...slide}
            transition={{ duration: reduce ? 0.12 : 0.22 }}
            className="flex flex-1 flex-col gap-[14px]"
          >
            {phase === 'welcome' ? (
              <>
                <WelcomeIntro firstName={plan.greetingName} onContinue={startSteps} />
                {error ? <AuthAlert>{error}</AuthAlert> : null}
              </>
            ) : current ? (
              <>
                {error ? <AuthAlert>{error}</AuthAlert> : null}
                {renderStep(current, plan, {
                  step: current,
                  onDone: advance,
                  onSkip: () => {
                    rememberSkipped(current.id);
                    advance();
                  },
                })}
              </>
            ) : null}
          </motion.div>
        </AnimatePresence>
      </AuthMain>
    </AuthFrame>
  );
}
