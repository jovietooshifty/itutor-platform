'use client';

// The building blocks of the teacher verification screens, drawn with the new design system
// (components/ui): the DS Button and Tag, hairline cards with the card radius, the page's own
// input and label look (see TutorProfileEditV2) and the brand-green number tile from StepList.
// The exports and their props are the same as before, so the step screens and the dev gallery
// did not have to change shape.
//
// Text on brand green is ink, never white (the DS rule). Red is only for what needs the teacher
// to act. Do not give a step its own colour: state is shown by the tag and the tile.

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Check, Circle, WarningCircle } from '@phosphor-icons/react';
import { Button } from '@/components/ui/Button';
import { Tag, type TagProps } from '@/components/ui/Tag';
import type { StepStatus } from '@/lib/verificationV2/constants';
import { cn } from '@/lib/utils';

export const SUPPORT_EMAIL = 'hello@myitutor.com';

export type StepState = StepStatus | 'optional';

/** The checklist's steps, in the order they are shown. They can be done in ANY order. */
export const CHECKLIST_META = {
  name: { title: 'Name on your ID', subtitle: 'Your first and last name, exactly as on your government ID.' },
  identity: { title: 'Upload your ID', subtitle: 'A quick check of your government ID and a selfie, done by Didit.' },
  credentials: { title: 'Credentials', subtitle: 'Add each qualification you teach from, with a photo of the certificate.' },
  details: { title: 'Other details (optional)', subtitle: 'Up to three more things students may want to know.' },
} as const;

const PILL: Record<StepState, { label: string; tone: NonNullable<TagProps['tone']> }> = {
  not_started: { label: 'Not started', tone: 'outline' },
  in_progress: { label: 'In progress', tone: 'warning' },
  done: { label: 'Done', tone: 'brand' },
  // Red only for what needs the teacher to act.
  needs_changes: { label: 'Needs changes', tone: 'danger' },
  optional: { label: 'Optional', tone: 'outline' },
};

/** A step screen that can save what is on it. The Save button under the step calls this. */
export interface StepHandle {
  /** Saves anything typed or chosen on the screen. Resolves false when it could not (the step shows why). */
  save(): Promise<boolean>;
}

/** The little tile that carries a step's number, or its tick / warning once it has a state. */
const TILE: Record<StepState, string> = {
  not_started: 'bg-surface-sunken text-ink-muted',
  in_progress: 'bg-accent-yellow text-ink',
  done: 'bg-brand text-ink',
  needs_changes: 'bg-danger text-on-ink',
  optional: 'bg-surface-sunken text-ink-muted',
};

function Tile({ state, n, size = 28 }: { state: StepState; n?: number; size?: 22 | 28 | 32 }) {
  const icon = size === 22 ? 12 : 16;
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center rounded-ds-sm font-display font-extrabold leading-none',
        size === 22 ? 'size-[22px] text-[11px]' : size === 28 ? 'size-[28px] text-[13px]' : 'size-[32px] text-[14px]',
        TILE[state]
      )}
    >
      {state === 'done' ? (
        <Check size={icon} weight="bold" />
      ) : state === 'needs_changes' ? (
        <WarningCircle size={icon} weight="bold" />
      ) : n ? (
        n
      ) : (
        <Circle size={icon} weight="bold" />
      )}
    </span>
  );
}

/**
 * "Step X of N" with a filled bar, and one tappable button per step showing whether it is done,
 * in progress, not started or needs changes. Any step can be opened at any time.
 */
export function StepBar({
  steps,
  current,
  onSelect,
}: {
  steps: { key: string; label: string; state: StepState }[];
  current: number;
  onSelect: (index: number) => void;
}) {
  const n = steps.length;
  const pct = Math.round(((current + 1) / n) * 100);
  return (
    <div className="rounded-ds-card bw-hair border-border bg-surface-card p-ds-card">
      <div className="flex items-baseline justify-between gap-ds-3">
        <span className="font-display text-[17px] font-extrabold leading-[21px] text-ink">
          Step {current + 1} of {n}
        </span>
        <span className="truncate text-[14px] text-ink-muted">{steps[current]?.label}</span>
      </div>
      <div
        className="mt-ds-2 h-[10px] overflow-hidden rounded-ds-full bg-surface-sunken"
        role="progressbar"
        aria-valuenow={current + 1}
        aria-valuemin={1}
        aria-valuemax={n}
        aria-label="Verification steps"
      >
        <div className="h-full rounded-ds-full bg-brand transition-all duration-300" style={{ width: `${pct}%` }} />
      </div>
      <ol className="mt-ds-3 grid grid-cols-4 gap-[6px]">
        {steps.map((s, i) => (
          <li key={s.key} className="min-w-0">
            <button
              type="button"
              onClick={() => onSelect(i)}
              aria-current={i === current ? 'step' : undefined}
              className={cn(
                'ds-press flex min-h-[56px] w-full cursor-pointer flex-col items-center justify-center gap-[4px] rounded-ds-sm px-[2px] py-[6px] text-[12px] font-extrabold leading-tight text-ink',
                'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
                'md:min-h-[48px] md:flex-row md:gap-ds-2',
                i === current ? 'bw-bold border-ink bg-surface-card' : 'bw-hair border-border bg-surface-card'
              )}
            >
              <Tile state={s.state} n={i + 1} size={22} />
              <span className="max-w-full truncate">{s.label}</span>
              <span className="sr-only">{PILL[s.state].label}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The state tag: the DS Tag, in the tone that matches the step's state. */
export function StatePill({ state }: { state: StepState }) {
  const p = PILL[state];
  return (
    <Tag tone={p.tone} className="shrink-0">
      {p.label}
    </Tag>
  );
}

type CardTone = 'default' | 'success' | 'warning' | 'danger';
const CARD_TONE: Record<CardTone, string> = {
  default: 'bg-surface-card border-border',
  success: 'bg-surface-card border-brand',
  warning: 'bg-accent-yellow/15 border-accent-yellow',
  danger: 'bg-danger-soft border-danger',
};

/**
 * With a title this is a step card: a header with the number or state tile, the title, a line of
 * explanation and the state tag, then the body. Without one it is a plain card for a message, in a
 * `tone`. `collapsed` shows only the header; with `onOpen` the header is a button.
 */
export function Card({
  children,
  className = '',
  title,
  subtitle,
  state,
  tone = 'default',
  collapsed = false,
  onOpen,
}: {
  children?: ReactNode;
  className?: string;
  title?: string;
  subtitle?: string;
  state?: StepState;
  tone?: CardTone;
  collapsed?: boolean;
  onOpen?: () => void;
}) {
  if (!title) {
    return <div className={cn('rounded-ds-card bw-hair p-ds-card text-ink', CARD_TONE[tone], className)}>{children}</div>;
  }

  const head = (
    <>
      <Tile state={state ?? 'not_started'} size={32} />
      <span className="min-w-0 flex-1 text-left">
        <span className="block text-[17px] font-extrabold leading-[21px] text-ink">{title}</span>
        {subtitle && <span className="mt-[2px] block text-[14px] leading-5 text-ink-muted">{subtitle}</span>}
      </span>
      {state && <StatePill state={state} />}
    </>
  );

  return (
    <section className={cn('rounded-ds-card bw-hair border-border bg-surface-card', className)}>
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            'ds-press flex min-h-[56px] w-full cursor-pointer items-start gap-ds-3 rounded-ds-card p-ds-card text-left',
            'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
            !collapsed && 'rounded-b-none bw-b-hair border-line-soft'
          )}
        >
          {head}
        </button>
      ) : (
        <header className={cn('flex items-start gap-ds-3 p-ds-card', !collapsed && 'bw-b-hair border-line-soft')}>{head}</header>
      )}
      {!collapsed && <div className="p-ds-card">{children}</div>}
    </section>
  );
}

/** "N of M complete" with the bar. */
export function ProgressCard({ completed, total, hint }: { completed: number; total: number; hint?: string }) {
  const pct = Math.round((completed / total) * 100);
  return (
    <div className="rounded-ds-card bw-hair border-border bg-surface-card p-ds-card">
      <div className="flex items-baseline justify-between gap-ds-3">
        <span className="font-display text-[17px] font-extrabold text-ink">
          {completed} of {total} complete
        </span>
        {hint && <span className="text-[14px] text-ink-muted">{hint}</span>}
      </div>
      <div
        className="mt-ds-2 h-[10px] overflow-hidden rounded-ds-full bg-surface-sunken"
        role="progressbar"
        aria-valuenow={completed}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-label="Verification progress"
      >
        <div className="h-full rounded-ds-full bg-brand transition-all duration-500" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** The yellow notice: something to read or do, nothing has gone wrong. */
export function Notice({ children, className = '', role }: { children: ReactNode; className?: string; role?: 'status' | 'alert' }) {
  return (
    <div role={role} className={cn('rounded-ds-card bw-hair border-accent-yellow bg-accent-yellow/15 px-ds-card py-ds-3 text-[14px] leading-5 text-ink', className)}>
      {children}
    </div>
  );
}

/** A calm result box (verified, on its way): brand border, no alarm. */
export function SuccessBox({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={cn('rounded-ds-card bw-hair border-brand bg-surface-card px-ds-card py-ds-3 text-[14px] leading-5 text-ink', className)}>{children}</div>;
}

/** Red: something failed and the teacher has to act. */
export function DangerBox({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={cn('rounded-ds-card bw-hair border-danger bg-danger-soft px-ds-card py-ds-3 text-[14px] leading-5 text-ink', className)}>{children}</div>;
}

export function ErrorBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="mb-ds-4 rounded-ds-card bw-hair border-danger bg-danger-soft px-ds-card py-ds-3 text-[14px] leading-5 text-ink">
      {message}
    </div>
  );
}

export function PrimaryButton(props: {
  busy?: boolean;
  disabled?: boolean;
  onClick?: () => unknown;
  className?: string;
  type?: 'button' | 'submit';
  children: ReactNode;
}) {
  const { busy, children, className, disabled, onClick, type } = props;
  return (
    <Button type={type} disabled={disabled || busy} onClick={onClick} className={className}>
      {busy ? 'Please wait…' : children}
    </Button>
  );
}

export function SecondaryButton(props: { disabled?: boolean; onClick?: () => unknown; className?: string; children: ReactNode }) {
  return (
    <Button variant="outline" {...props} />
  );
}

/** A link that looks like the DS outline Button (the DS Button is a <button> and cannot navigate). */
export const linkButtonClass =
  'ds-press mb-[3px] inline-flex h-[42px] items-center justify-center rounded-ds-btn bw-bold border-ink bg-surface-card px-ds-4 font-body text-[14px] font-extrabold leading-none text-ink no-underline shadow-edge-ink active:translate-y-[2px] active:shadow-edge-ink-active focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-ink';

export function LinkButton({ href, children, className, ...rest }: { href: string; children: ReactNode; className?: string } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'className'>) {
  const external = href.startsWith('mailto:');
  return external ? (
    <a href={href} className={cn(linkButtonClass, className)} {...rest}>
      {children}
    </a>
  ) : (
    <Link href={href} className={cn(linkButtonClass, className)} {...rest}>
      {children}
    </Link>
  );
}

/** Form field look, the same as the Edit profile page: label above, hairline box, 52px tall. */
export const inputClass =
  'w-full h-[52px] rounded-ds-sm bw-hair border-border-strong bg-surface-card px-[15px] font-body text-[16px] text-ink focus:outline-none focus:ring-2 focus:ring-brand disabled:opacity-50';
export const labelClass = 'mb-[6px] block font-body text-[15px] font-extrabold text-ink';
export const hintClass = 'mt-[6px] font-body text-[13px] leading-[18px] text-ink-muted';

/** Shown when the automatic check cannot continue. There is no manual identity review. */
export function SupportNote({ reason }: { reason: string }) {
  return (
    <Notice>
      <p className="font-extrabold">{reason}</p>
      <p className="mt-1">
        Please contact us at{' '}
        <a className="ds-link font-extrabold text-brand-edge" href={`mailto:${SUPPORT_EMAIL}?subject=Teacher%20identity%20check`}>
          {SUPPORT_EMAIL}
        </a>{' '}
        and we will help.
      </p>
    </Notice>
  );
}

/** Reads an API error body without throwing on non-JSON. */
export async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json();
    return typeof body?.error === 'string' ? body.error : fallback;
  } catch {
    return fallback;
  }
}
