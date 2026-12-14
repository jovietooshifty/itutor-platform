'use client';

/**
 * ClassCardSlim — one class in a list, a fixed 76px tall, no icon.
 *
 *   Class name ........................ TT$120/mo | Free
 *   Wed 9 Dec · 4:00 PM ............... TODAY
 *   ● No upcoming session
 *
 * Every card is the same height whatever the schedule: a long weekly pattern
 * shows only its first line, and nothing about seats or students appears here
 * (that lives on the class itself). Design: "iTutor slim class card redesign".
 * A string title loses any age range ("Form 4 (14–15)" -> "Form 4"): cards
 * show the level name only (owner, 13 Dec 2026).
 */

import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { AST_TIME_ZONE } from '@/lib/utils/scheduleFormat';
import { stripAgeRange } from '@/lib/ui/text';
import { Tag } from './Tag';

export interface ClassCardSlimProps {
  href: string;
  title: ReactNode;
  /** Monthly price in TT$; 0 / null = Free. */
  price?: number | null;
  /** Crash course: `price` is the one-time course fee, shown "total · Pay once". */
  course?: boolean;
  /** Next session start (ISO). Wins over `schedule`. */
  nextStart?: string | null;
  /** Fallback when only a pattern is known ("Wed · 4:00 PM"); first line only. */
  schedule?: string | null;
  /** Live class with nothing scheduled. */
  noUpcoming?: boolean;
  /** Draft / paused etc. replace the day line. */
  statusText?: string | null;
  className?: string;
}

const money = (n: number) => `TT$${n.toLocaleString('en-US', { maximumFractionDigits: n % 1 ? 2 : 0 })}`;

function parts(iso: string): { day: string; time: string; today: boolean } {
  const d = new Date(iso);
  const key = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: AST_TIME_ZONE });
  return {
    day: d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: AST_TIME_ZONE }),
    time: d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: AST_TIME_ZONE }),
    today: key(d) === key(new Date()),
  };
}

export function ClassCardSlim({ href, title, price, course, nextStart, schedule, noUpcoming, statusText, className }: ClassCardSlimProps) {
  const free = !price || price <= 0;
  const next = nextStart ? parts(nextStart) : null;
  const firstLine = schedule ? schedule.split(/\r?\n/)[0] : '';

  return (
    <Link
      href={href}
      className={cn(
        'ds-press grid h-[76px] min-w-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-[22px_20px] content-center items-center gap-x-ds-3 gap-y-[4px]',
        'rounded-ds-card bw-hair border-border bg-surface-card px-ds-card font-body text-ink no-underline',
        'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
        className
      )}
    >
      <span className="min-w-0 truncate font-display text-[16px] font-extrabold leading-[22px]">{typeof title === 'string' ? stripAgeRange(title) || title : title}</span>
      <span className="justify-self-end whitespace-nowrap font-display text-[16px] font-extrabold leading-[22px] tabular-nums">
        {free ? (
          <span className="text-brand-deep">Free</span>
        ) : (
          <>
            {money(price as number)}
            <span className="font-body text-[12px] font-bold text-ink-muted">{course ? ' total · Pay once' : '/mo'}</span>
          </>
        )}
      </span>

      <span className="min-w-0 truncate text-[14px] leading-5 text-ink-muted tabular-nums">
        {statusText ? (
          <span className="font-bold text-ink">{statusText}</span>
        ) : next ? (
          <>
            <span className="font-bold text-ink">{next.day}</span> · {next.time}
          </>
        ) : firstLine ? (
          <span className="font-bold text-ink">{firstLine}</span>
        ) : noUpcoming ? (
          <>
            <span aria-hidden className="mr-2 inline-block size-2 rounded-full bg-accent-orange align-middle" />
            <span className="font-bold text-ink">No upcoming session</span>
          </>
        ) : (
          <span>No sessions yet</span>
        )}
      </span>
      <span className="justify-self-end">{next?.today ? <Tag tone="brand">Today</Tag> : null}</span>
    </Link>
  );
}

export default ClassCardSlim;
