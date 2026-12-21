'use client';

import type { VerificationV2StateDto } from '@/lib/verificationV2/constants';
import { Card, DangerBox, LinkButton, Notice, PrimaryButton, SUPPORT_EMAIL, hintClass } from './ui';

interface Props {
  state: VerificationV2StateDto;
  /** A removed teacher starts again. */
  onReapply?: () => void;
  busy?: boolean;
}

/** DD Mon YYYY, the site's date format. */
function fmt(iso: string | Date | null): string | null {
  if (!iso) return null;
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return Number.isNaN(d.getTime())
    ? null
    : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** The date we aim to have decided by: 14 days after submission. A date, never a countdown. */
export function expectedBy(submittedAt: string | null): string | null {
  if (!submittedAt) return null;
  const d = new Date(submittedAt);
  if (Number.isNaN(d.getTime())) return null;
  return fmt(new Date(d.getTime() + 14 * 86_400_000));
}

function SupportLink({ subject, children }: { subject: string; children: React.ReactNode }) {
  return (
    <LinkButton href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}`}>{children}</LinkButton>
  );
}

/** The reason a decision gave, in a white box inside the tinted card. */
function Reason({ text }: { text: string }) {
  return (
    <div className="mt-ds-3 rounded-ds-card bw-hair border-border bg-surface-card p-ds-card text-[14px] leading-5 text-ink">
      <p className="font-extrabold">Reason</p>
      <p className="mt-1">{text}</p>
    </div>
  );
}

export default function StatusView({ state, onReapply, busy }: Props) {
  const submitted = fmt(state.submittedAt);
  const by = expectedBy(state.submittedAt);
  const ref = state.reference;

  switch (state.status) {
    case 'NOT_STARTED':
      return (
        <Card>
          <h2 className="m-0 text-[17px] font-extrabold text-ink">Get verified</h2>
          <p className="mt-1 text-[14px] leading-5 text-ink-muted">
            Check your identity and add your qualifications, in any order. It takes about five minutes.
          </p>
        </Card>
      );

    case 'IN_REVIEW':
      return (
        <Card tone="warning">
          <h2 className="m-0 text-[17px] font-extrabold text-ink">Submitted, in review</h2>
          <p className="mt-1 text-[14px] leading-5 text-ink">
            Our team is reviewing your application{submitted ? ` (submitted ${submitted})` : ''}.
            {by ? ` We aim to decide by ${by}.` : ''} You cannot change it while it is being reviewed, and this page
            updates by itself when there is a decision.
          </p>
        </Card>
      );

    case 'VERIFIED':
      return (
        <Card tone="success">
          <h2 className="m-0 text-[17px] font-extrabold text-ink">Verified</h2>
          <p className="mt-1 text-[14px] leading-5 text-ink">Your application has been approved. Your Verified badge now shows on your profile.</p>
        </Card>
      );

    case 'REJECTED':
      return (
        <Card tone="danger">
          <h2 className="m-0 text-[17px] font-extrabold text-ink">Not approved</h2>
          {state.decisionReason && <Reason text={state.decisionReason} />}
          <p className="mt-ds-3 text-[14px] leading-5 text-ink">Fix the step marked below, then send your application again. Nothing else has to change.</p>
          {ref && <p className={hintClass}>Reference {ref}</p>}
          <div className="mt-ds-4 flex flex-wrap gap-ds-3">
            <SupportLink subject={`Verification ${ref ?? ''}`.trim()}>Contact support</SupportLink>
          </div>
        </Card>
      );

    case 'REVERIFICATION_REQUIRED':
      return (
        <Card tone="warning">
          <h2 className="m-0 text-[17px] font-extrabold text-ink">Please verify again</h2>
          <p className="mt-1 text-[14px] leading-5 text-ink">
            Check your details, add anything that is missing and submit for review. What you sent before has been kept.
          </p>
          {state.decisionReason && <Reason text={state.decisionReason} />}
        </Card>
      );

    case 'REVOKED':
      return (
        <Card tone="danger">
          <h2 className="m-0 text-[17px] font-extrabold text-ink">Verification removed</h2>
          <p className="mt-1 text-[14px] leading-5 text-ink">
            Your verified badge has been removed. You can apply again: fix what the reason says and send your
            application for a new review. What you sent before has been kept.
          </p>
          {state.decisionReason && <Reason text={state.decisionReason} />}
          {ref && <p className={hintClass}>Reference {ref}</p>}
          <div className="mt-ds-4 flex flex-wrap gap-ds-3">
            {onReapply && (
              <PrimaryButton onClick={onReapply} busy={busy}>
                Apply again
              </PrimaryButton>
            )}
            <SupportLink subject={`Verification ${ref ?? ''}`.trim()}>Contact support</SupportLink>
          </div>
        </Card>
      );

    default:
      // IN_PROGRESS is shown as the wizard, never here.
      return null;
  }
}
