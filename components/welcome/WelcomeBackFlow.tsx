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
import { ArrowLeft } from '@phosphor-icons/react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AuthAlert, Wordmark } from '@/components/auth/v2/AuthKit';
import { DS_ROOT_CLASS } from '@/components/ui';
import { SAFE_AREA_PADDING, SystemBarBackdrop } from '@/components/ui/SystemBars';
import type { WelcomePlan, WelcomeStep } from '@/lib/welcome/plan';
import WelcomeIntro from './WelcomeIntro';
import { startTour } from '@/lib/welcome/tour';
import { HOME, isHomePath } from '@/lib/welcome/home';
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

/** The flow's own page frame: the phone column on a phone, a wider readable column on a desktop. */
function WelcomeFrame({ children }: { children: React.ReactNode }) {
  return (
    // No min-height: a page exactly one screen tall, with a button pinned to its bottom,
    // is what made iOS shove the page up when the keyboard opened and push the field
    // off the top. The page is as tall as its content; the colour comes from a fixed
    // backdrop so a short page still fills the screen.
    <div className={`${DS_ROOT_CLASS} ${SAFE_AREA_PADDING} bg-surface-page font-body text-ink`}>
      <SystemBarBackdrop className="bg-surface-page" />
      <div aria-hidden className="fixed inset-0 -z-10 bg-surface-page" />
      <div className="mx-auto flex w-full max-w-[440px] flex-col md:max-w-[760px] md:pt-10">{children}</div>
    </div>
  );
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
    // A deep link to somewhere other than Home (a QR code, a shared class) is honoured
    // and skips the tour. Home is not a deep link: a login that remembered
    // /tutor/dashboard still gets the tour. Settings has "Replay tour".
    if (next && !isHomePath(next, plan.role)) return router.replace(next);
    // The tour is armed before anything else and only draws on the app's own pages
    // (NewUiShell), so after the one-time Finder the user meets it on their first page.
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
    router.replace(first ?? next ?? HOME[plan.role] ?? '/');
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

  // Back goes to the screen before, and from the first screen to the welcome. Answers
  // already saved stay saved; the screen just asks again.
  const goBack = () => {
    setError(null);
    if (index > 0) setIndex(index - 1);
    else setPhase('welcome');
  };

  const startSteps = () => {
    if (steps.length === 0) void finish();
    else setPhase('steps');
  };

  const slide = reduce
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : { initial: { opacity: 0, x: 28 }, animate: { opacity: 1, x: 0 }, exit: { opacity: 0, x: -28 } };

  return (
    <WelcomeFrame>
      <div className="flex h-[60px] shrink-0 items-center gap-2 px-5">
        {phase === 'steps' && steps.length > 0 ? (
          <button
            type="button"
            onClick={goBack}
            aria-label="Back"
            className="-ml-3 flex h-[44px] w-[44px] items-center justify-center rounded-full text-ink"
          >
            <ArrowLeft size={22} weight="bold" aria-hidden />
          </button>
        ) : null}
        <Wordmark />
      </div>
      {phase === 'steps' && steps.length > 0 ? (
        <div className="mx-5 mb-2 h-2 overflow-hidden rounded-full bg-surface-sunken" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-brand transition-[width] duration-300" style={{ width: `${Math.max(progress, 6)}%` }} />
        </div>
      ) : null}
      <main className="flex flex-1 flex-col gap-[14px] px-5 pb-6 pt-1 md:px-8 md:pb-12 md:pt-6">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={phase === 'welcome' ? 'welcome' : `step-${current?.id ?? 'none'}-${index}`}
            {...slide}
            transition={{ duration: reduce ? 0.12 : 0.22 }}
            className="flex flex-col gap-[14px]"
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
      </main>
    </WelcomeFrame>
  );
}
