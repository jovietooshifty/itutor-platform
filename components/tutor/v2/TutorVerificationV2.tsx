'use client';

/**
 * Tutor Verification, new UI — /tutor/verification. Canvas m27 (and the
 * badge card on d11).
 *
 * REAL DATA: GET /api/verification/request (profile status + latest request),
 * mapped to the canvas's five steps in ./verificationSteps.
 *
 * Copy changed from the canvas, on purpose:
 * - The canvas asks for "a government ID and one teaching credential". The
 *   real upload takes one qualification document (CSEC / CAPE certificate or
 *   results slip, or another teaching credential). It never asks for an ID,
 *   so this screen does not say it does.
 * - "Our payment provider may still run its own checks before your first
 *   withdrawal" is dropped: payouts are bank transfers with no provider check.
 *
 * "Apply" opens the existing upload screen (?apply=1) inside the new shell.
 * It keeps its old look until that screen is redrawn. PROVISIONAL.
 */

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Check } from '@phosphor-icons/react';
import { Button, Card, Tag } from '@/components/ui';
import { cn } from '@/lib/utils';
import { useProfile } from '@/lib/hooks/useProfile';
import TutorV2Shell from './TutorV2Shell';
import { TutorShellEmbedded } from '@/components/tutor/TutorShell';
import {
  VERIFY_STEPS,
  fetchVerification,
  verifyLabel,
  verifyReason,
  verifyStep,
  verifyTone,
  type VerificationState,
  type VerifyStep,
} from './verificationSteps';

export default function TutorVerificationV2({ legacy }: { legacy: ReactNode }) {
  const [apply, setApply] = useState<boolean | null>(null);
  // Read ?apply=1 on mount AND on Back/Forward. Pushing the same route with a
  // new query does not remount this component, so a mount-only read left the
  // Apply button doing nothing but scrolling to the top.
  useEffect(() => {
    const read = () => setApply(new URLSearchParams(window.location.search).get('apply') === '1');
    read();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);
  const openApply = () => {
    window.history.pushState(null, '', '/tutor/verification?apply=1');
    setApply(true);
    // Land on the upload form itself, not the top of the swapped-in page
    // (scrollTo(0, 0) left the tutor at a header with the form below the fold,
    // which read as "Apply just scrolls back to the top"). Top only as fallback.
    window.setTimeout(() => {
      const target = document.getElementById('tutor-verification-upload');
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      else window.scrollTo(0, 0);
    }, 150);
  };

  if (apply === null) return <TutorV2Shell title="Verification">{null}</TutorV2Shell>;
  if (apply) {
    return (
      <TutorV2Shell title="Verification" width="wide">
        <TutorShellEmbedded.Provider value>{legacy}</TutorShellEmbedded.Provider>
      </TutorV2Shell>
    );
  }
  return (
    <TutorV2Shell title="Verification">
      <VerificationBody onApply={openApply} />
    </TutorV2Shell>
  );
}

function VerificationBody({ onApply }: { onApply: () => void }) {
  const router = useRouter();
  const { profile, loading } = useProfile();
  const [state, setState] = useState<VerificationState | null | undefined>(undefined);

  useEffect(() => {
    if (loading) return;
    if (!profile || profile.role !== 'tutor') {
      router.push('/login');
      return;
    }
    let cancelled = false;
    fetchVerification().then((v) => {
      if (!cancelled) setState(v);
    });
    return () => {
      cancelled = true;
    };
  }, [profile, loading, router]);

  const back = () => {
    if (window.history.length > 1) router.back();
    else router.push('/tutor/profile');
  };

  if (state === undefined) {
    return (
      <div className="flex flex-col gap-ds-4" aria-busy>
        <div className="h-[36px] w-[200px] animate-pulse rounded-ds-card bg-surface-sunken" />
        <div className="h-[220px] animate-pulse rounded-ds-card bg-surface-sunken" />
      </div>
    );
  }

  const step = verifyStep(state);
  const reason = verifyReason(state ?? null);
  const label = verifyLabel(state ?? null);
  const pending = state?.pendingCount ?? 0;
  // With verification v2 on, Reapply goes to the v2 flow (middleware routes
  // /tutor/verification there); v1 opens the upload form in place.
  const reapply = () => {
    if (state?.v2) router.push('/tutor/verification');
    else onApply();
  };

  const intro = (
    <div className="flex flex-col gap-ds-1">
      <span className="text-[12px] font-extrabold uppercase tracking-[1.2px] text-ink-muted">Verified badge</span>
      <h1 className="ds-page-title m-0">iTutor Verified</h1>
      <p className="m-0 text-[15px] text-ink-muted">
        Optional. You can teach online and get paid without it; in-person classes need it.
      </p>
    </div>
  );

  const loadError =
    state === null ? (
      <p className="m-0 rounded-ds-card bw-hair border-danger bg-danger-soft p-ds-4 text-[14px] font-bold text-ink">
        We couldn&apos;t load your verification status. Try again in a moment.
      </p>
    ) : null;

  // NOT APPLIED: one card, one action. The five-step list and the separate
  // "What we ask for" card were more reading than a tutor who has not started
  // needs (owner, 13 Dec 2026).
  if (step === 'Not applied') {
    return (
      <div className="flex flex-col gap-ds-4">
        {intro}
        {loadError}
        <Card
          title="Get the Verified badge"
          body="Upload one teaching qualification: a CSEC or CAPE certificate or results slip, or another teaching credential. Only the review team sees it. A decision usually takes 1–2 business days."
          className="gap-ds-2"
        >
          <div className="flex flex-wrap gap-ds-3 pt-ds-2">
            <Button onClick={onApply}>
              {state?.v2?.status === 'IN_PROGRESS' ? 'Continue' : 'Apply'}
            </Button>
            <Button variant="outline" onClick={back}>
              Not now
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  // REJECTED: say so, give the reason when one is stored, offer Reapply.
  if (step === 'Rejected') {
    return (
      <div className="flex flex-col gap-ds-4">
        {intro}
        {loadError}
        <Card tone="alert" eyebrow="Status" title={label} className="gap-ds-2">
          {reason ? (
            <div className="mt-ds-1 rounded-ds-sm bg-surface-card p-ds-3">
              <span className="block text-[12px] font-extrabold uppercase tracking-[0.04em] text-ink-muted">Reason</span>
              <p className="m-0 mt-[2px] whitespace-pre-wrap break-words text-[14px] leading-5 text-ink">{reason}</p>
            </div>
          ) : (
            <p className="m-0 text-[14px] leading-5 text-ink">The review team could not approve your application.</p>
          )}
          <p className="m-0 text-[14px] leading-5 text-ink">Fix what the reason says, or upload a clearer copy or a different credential.</p>
          <div className="flex flex-wrap gap-ds-3 pt-ds-2">
            <Button onClick={reapply}>Reapply</Button>
            <Button variant="outline" onClick={back}>
              Back
            </Button>
          </div>
        </Card>
        <p className="m-0 text-[14px] text-ink-muted">Separate from payouts. You get paid with or without the badge.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-ds-4">
      {intro}
      {loadError}

      <Card
        eyebrow="Status"
        title={step}
        body={
          step === 'Approved'
            ? 'Families see the Verified badge on your profile.'
            : `The review team is looking at ${pending > 1 ? `your ${pending} documents` : 'your application'}. This usually takes 1–2 business days.`
        }
      >
        <StepList current={step} />
      </Card>

      <p className="m-0 text-[14px] text-ink-muted">Separate from payouts. You get paid with or without the badge.</p>

      <div className="flex flex-wrap gap-ds-3">
        <Button variant="outline" onClick={back}>
          Back
        </Button>
      </div>
    </div>
  );
}

/** The five steps as a vertical list; the current one is marked. */
export function StepList({ current, className }: { current: VerifyStep; className?: string }) {
  // "Rejected" is a branch off "Under review", not a step after it, so
  // it only shows as reached when it is the current state.
  const order = VERIFY_STEPS.indexOf(current);
  return (
    <ol className={cn('m-0 mt-ds-3 flex list-none flex-col gap-ds-2 p-0', className)}>
      {VERIFY_STEPS.map((s, i) => {
        const isCurrent = s === current;
        const done =
          !isCurrent &&
          (current === 'Approved'
            ? s !== 'Rejected' && s !== 'Not applied'
            : i < order && s !== 'Rejected' && s !== 'Not applied');
        return (
          <li key={s} className="flex items-center gap-ds-2 text-[14px]">
            <span
              className={cn(
                'flex size-[22px] shrink-0 items-center justify-center rounded-ds-full bw-hair',
                isCurrent ? 'border-ink bg-ink text-on-ink' : done ? 'border-brand bg-brand text-ink' : 'border-line-soft text-ink-muted'
              )}
              aria-hidden
            >
              {done ? <Check size={12} weight="bold" /> : isCurrent ? <i className="size-[6px] rounded-ds-full bg-brand" /> : null}
            </span>
            <span className={cn(isCurrent ? 'font-extrabold text-ink' : 'text-ink-muted')}>{s}</span>
            {isCurrent ? (
              <Tag tone={verifyTone(s)} className="ml-auto">
                Now
              </Tag>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
