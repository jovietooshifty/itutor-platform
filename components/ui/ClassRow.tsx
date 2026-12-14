'use client';

/**
 * ClassRow — one class in a list: subject tile, title, tutor and schedule, and
 * the monthly price on the right.
 *
 * Renders as a <button> when `onClick` is given and a <div> otherwise, so a
 * row that does nothing is not announced as a control. Use `flat` to drop the
 * card chrome when the row sits inside a Card with other content.
 *
 * Prices are formatted by the caller as `TT$180`; `unit` defaults to `/month`.
 *
 * Age ranges ("Form 4 (14–15)", "· 16–18") are dropped from a string title or
 * meta line: cards show the level name only (owner, 13 Dec 2026).
 */

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { stripAgeRange } from '@/lib/ui/text';
import { SubjectTile, type SubjectColor } from './SubjectTile';

export interface ClassRowProps {
  /** @deprecated The tile no longer shows letters (13 Dec 2026); optional. */
  code?: string;
  color?: SubjectColor;
  title: ReactNode;
  /** Tutor · days · time. */
  meta?: ReactNode;
  /** e.g. "TT$180". */
  price?: string;
  /** Default "/month". */
  unit?: string;
  /** Drop the card chrome when nested in a Card. */
  flat?: boolean;
  onClick?: () => void;
  className?: string;
}

export function ClassRow({
  code,
  color,
  title,
  meta,
  price,
  unit = '/month',
  flat,
  onClick,
  className,
}: ClassRowProps) {
  const classes = cn(
    'flex w-full items-center gap-ds-3 text-left font-body text-ink',
    flat
      ? 'p-0 border-0 bg-transparent'
      : 'p-ds-card rounded-ds-card bw-hair border-border bg-surface-card',
    onClick &&
      'ds-press cursor-pointer focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
    className
  );

  const content = (
    <>
      <SubjectTile code={code} color={color} />

      <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
        <span className="font-extrabold text-[15px] leading-[18px]">
          {typeof title === 'string' ? stripAgeRange(title) || title : title}
        </span>
        {meta ? (
          <span className="text-[13px] leading-[18px] text-ink-muted">
            {typeof meta === 'string' ? stripAgeRange(meta) || meta : meta}
          </span>
        ) : null}
      </span>

      {price ? (
        <span className="flex-none pl-[6px] text-right tabular-nums lg:flex lg:items-baseline lg:gap-[2px] lg:whitespace-nowrap">
          <span className="block font-extrabold text-[15px] leading-[18px]">{price}</span>
          <span className="block text-[12px] leading-4 text-ink-muted lg:text-[13px]">{unit}</span>
        </span>
      ) : null}
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={classes}>
        {content}
      </button>
    );
  }

  return <div className={classes}>{content}</div>;
}

export default ClassRow;
