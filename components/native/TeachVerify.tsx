'use client';

/**
 * Where a new teacher lands in the app after creating their account.
 *
 *   TO05 "Get iTutor Verified"  64:8774  the checklist
 *   TO06 "Application sent"     64:8889  once the application is in review
 *
 * Both are read from the real verification state (/api/tutor/verification-v2/
 * state); the work itself happens in the existing flow at
 * /tutor/verification-v2, which this screen opens.
 *
 * Differences from the frames, each because the backend does not do the thing:
 * - The frame lists four checks (identity, police certificate, qualifications,
 *   teaching sample). iTutor checks THREE: your name, your identity, your
 *   qualifications. There is no police-certificate or teaching-sample upload, so
 *   they are not drawn.
 * - "Renews every year" is left off: nothing here states a renewal period.
 * - TO06 says we will "let you know", not "message you on WhatsApp in X working
 *   days": no turnaround or WhatsApp channel is defined anywhere in the product.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CaretRight, Certificate, Clock, GraduationCap, IdentificationCard, ShieldCheck, User } from '@phosphor-icons/react';
import '@/components/ui/ds-tokens.css';
import { DS_ROOT_CLASS } from '@/components/ui';
import { cn } from '@/lib/utils';
import { SAFE_AREA_PADDING, SystemBarBackdrop } from '@/components/ui/SystemBars';
import { AuthButton, Spinner, ULink } from '@/components/auth/v2/AuthKit';
import type { StepStatus, VerificationV2StateDto } from '@/lib/verificationV2/constants';

const GOLD = '#f5a524';

type Load = { kind: 'loading' } | { kind: 'ready'; state: VerificationV2StateDto };

export default function TeachVerify() {
  const router = useRouter();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetch('/api/tutor/verification-v2/state', { cache: 'no-store' });
        if (!live) return;
        if (res.status === 401 || res.status === 403) return router.replace('/login');
        // Verification switched off, or not set up here: nothing to do on this screen.
        if (!res.ok) return router.replace('/tutor/dashboard');
        const state = (await res.json()) as VerificationV2StateDto;
        if (state.status === 'VERIFIED') return router.replace('/tutor/dashboard');
        setLoad({ kind: 'ready', state });
      } catch {
        if (live) router.replace('/tutor/dashboard');
      }
    })();
    return () => {
      live = false;
    };
  }, [router]);

  if (load.kind === 'loading') {
    return (
      <Frame>
        <div className="flex flex-1 items-center justify-center text-ink-muted">
          <Spinner />
        </div>
      </Frame>
    );
  }
  return load.state.status === 'IN_REVIEW' ? <Sent state={load.state} /> : <Checklist state={load.state} />;
}

function Frame({ children, back }: { children: React.ReactNode; back?: boolean }) {
  const router = useRouter();
  return (
    <div className={cn(DS_ROOT_CLASS, SAFE_AREA_PADDING, 'flex min-h-[100dvh] flex-col bg-surface-page font-body text-ink')}>
      <SystemBarBackdrop className="bg-surface-page" />
      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col">
        {back ? (
          <div className="flex h-[60px] shrink-0 items-center pl-1">
            <button
              type="button"
              onClick={() => router.back()}
              aria-label="Back"
              className="grid h-11 w-11 place-items-center rounded-full focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink"
            >
              <ArrowLeft size={22} weight="bold" aria-hidden />
            </button>
          </div>
        ) : null}
        {children}
      </div>
    </div>
  );
}

/* ─── TO05 ─── */

const ROWS: { key: 'name' | 'identity' | 'credentials'; title: string; sub: string; Icon: typeof User }[] = [
  { key: 'name', title: 'Your name', sub: 'The name on your ID', Icon: User },
  { key: 'identity', title: 'Identity', sub: 'ID card or passport, plus a selfie', Icon: IdentificationCard },
  { key: 'credentials', title: 'Qualifications', sub: 'Degree, diploma or CSEC/CAPE results', Icon: Certificate },
];

function Checklist({ state }: { state: VerificationV2StateDto }) {
  const done = ROWS.filter((r) => state.steps[r.key] === 'done').length;
  const nextKey = ROWS.find((r) => state.steps[r.key] !== 'done')?.key ?? null;
  const allDone = done === ROWS.length;

  return (
    <Frame back>
      <main className="flex flex-1 flex-col gap-3 px-4 pb-6 pt-2">
        <div className="flex items-center gap-3 pt-2">
          <span className="flex h-[68px] w-[68px] shrink-0 items-center justify-center rounded-[10px] border-2 border-ink bg-[#e5f8ec] shadow-[0_4px_0_rgb(var(--ds-ink))]">
            <span className="flex h-9 w-9 items-center justify-center rounded-[8px] border-2 border-ink bg-brand">
              <ShieldCheck size={22} weight="bold" aria-hidden />
            </span>
          </span>
          <div className="min-w-0">
            <h1 className="font-display text-[26px] font-extrabold leading-[1.1] tracking-[-0.26px]">Get iTutor Verified</h1>
            <p className="mt-1 text-[14px] leading-[18px] text-ink-muted">Parents see the badge on your profile</p>
          </div>
        </div>

        <div className="mt-2 flex items-center justify-between text-[13px] font-extrabold text-ink-muted">
          <span className="text-ink">
            {done} of {ROWS.length} done
          </span>
        </div>
        <div className="h-[14px] overflow-hidden rounded-[7px] border-2 border-ink bg-surface-card" role="progressbar" aria-valuemin={0} aria-valuemax={ROWS.length} aria-valuenow={done}>
          <div className="h-full border-r-2 border-ink bg-brand" style={{ width: `${(done / ROWS.length) * 100}%`, display: done ? 'block' : 'none' }} />
        </div>

        <ul className="m-0 mt-1 list-none overflow-hidden rounded-[10px] border border-border-strong bg-surface-card p-0">
          {ROWS.map(({ key, title, sub, Icon }, i) => (
            <li key={key} className={cn('flex items-center gap-3 px-4 py-3', i > 0 && 'border-t border-line-soft')}>
              <span
                className={cn(
                  'flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px]',
                  state.steps[key] === 'done' ? 'bg-brand' : 'border-2 border-ink'
                )}
              >
                <Icon size={20} weight="regular" aria-hidden />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[16px] font-extrabold leading-[1.2]">{title}</span>
                <span className="text-[14px] leading-[18px] text-ink-muted">{sub}</span>
              </span>
              <Pill status={state.steps[key]} next={key === nextKey} />
            </li>
          ))}
        </ul>

        {state.decisionReason && state.status !== 'IN_PROGRESS' && state.status !== 'NOT_STARTED' ? (
          <p className="rounded-[8px] border border-border-strong bg-surface-card px-3 py-2 text-[14px]">{state.decisionReason}</p>
        ) : null}

        <div className="flex-1" />
        <AuthButton tone="tutor" href="/tutor/verification-v2">
          {allDone ? 'Review and send' : done === 0 ? 'Start verification' : 'Continue verification'}
        </AuthButton>
        <div className="flex justify-center">
          <ULink href="/tutor/dashboard">Finish later</ULink>
        </div>
      </main>
    </Frame>
  );
}

function Pill({ status, next }: { status: StepStatus; next: boolean }) {
  const base = 'shrink-0 rounded-[4px] px-2 py-[3px] text-[12px] font-extrabold tracking-[0.72px]';
  if (status === 'done') return <span className={cn(base, 'bg-brand text-ink')}>DONE</span>;
  if (status === 'needs_changes') return <span className={cn(base, 'bg-danger text-on-ink')}>FIX</span>;
  if (next) return <span className={base} style={{ background: GOLD }}>NEXT</span>;
  return <span className={cn(base, 'bg-[#e2e7df] text-ink-muted')}>TO DO</span>;
}

/* ─── TO06 ─── */

function Sent({ state }: { state: VerificationV2StateDto }) {
  return (
    <Frame>
      <main className="flex flex-1 flex-col px-4 pb-6">
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <span
            className="flex h-[88px] w-[88px] items-center justify-center rounded-[14px] border-2 border-ink shadow-[0_4px_0_rgb(var(--ds-ink))]"
            style={{ background: GOLD }}
          >
            <Clock size={48} weight="regular" aria-hidden />
          </span>
          <h1 className="font-display text-[28px] font-extrabold leading-[1.1] tracking-[-0.28px]">Application sent</h1>
          <p className="max-w-[320px] text-[16px] leading-[22px] text-ink-muted">
            We&apos;re checking your details. We&apos;ll let you know as soon as it&apos;s reviewed.
          </p>
          {state.reference ? <p className="text-[13px] text-ink-muted">Reference {state.reference}</p> : null}

          <div className="mt-3 w-full overflow-hidden rounded-[10px] border border-border-strong bg-surface-card text-left">
            <p className="px-4 pt-3 text-[12px] font-extrabold uppercase tracking-[0.72px] text-ink-muted">While you wait</p>
            <WaitRow href="/tutor/profile" Icon={User} label="Finish your profile" />
            <WaitRow href="/tutor/classes" Icon={GraduationCap} label="Draft your first class" divider />
          </div>
        </div>
        <AuthButton tone="ink" href="/tutor/dashboard">
          Go to teacher home
        </AuthButton>
      </main>
    </Frame>
  );
}

function WaitRow({ href, Icon, label, divider }: { href: string; Icon: typeof User; label: string; divider?: boolean }) {
  return (
    <Link href={href} className={cn('flex min-h-[56px] items-center gap-3 px-4 py-2', divider && 'border-t border-line-soft')}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border-2 border-ink">
        <Icon size={18} weight="regular" aria-hidden />
      </span>
      <span className="flex-1 text-[16px] font-extrabold">{label}</span>
      <CaretRight size={18} weight="bold" aria-hidden />
    </Link>
  );
}
