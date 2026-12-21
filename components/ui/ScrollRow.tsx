'use client';

/**
 * ScrollRow — a horizontally scrolling row (tab pills) with an arrow on each
 * side that appears only when there is more to scroll that way. A row that runs
 * off the screen edge otherwise gives no hint that more tabs exist.
 *
 * The arrows sit BESIDE the scroller, not on top of it, so they never cover a
 * pill (an overlay clipped the last tab). The selected pill is scrolled into
 * view when the row first shows.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export default function ScrollRow({
  children,
  className,
  innerClassName,
  role,
  label,
}: {
  children: ReactNode;
  className?: string;
  innerClassName?: string;
  role?: string;
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(false);
  const [right, setRight] = useState(false);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setLeft(el.scrollLeft > 4);
    setRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    measure();
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    Array.from(el.children).forEach((c) => ro.observe(c));
    return () => ro.disconnect();
  }, [measure, children]);

  // Bring the selected pill into view once, on first show.
  useEffect(() => {
    const el = ref.current;
    const on = el?.querySelector<HTMLElement>('[aria-selected="true"], [aria-current="page"]');
    if (!el || !on) return;
    const want = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
    if (want > 0) el.scrollLeft = want;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const nudge = (dir: 1 | -1) =>
    ref.current?.scrollBy({ left: dir * Math.max(120, (ref.current?.clientWidth ?? 240) * 0.6), behavior: 'smooth' });

  const arrow = (dir: 1 | -1, show: boolean) =>
    show ? (
      <button
        type="button"
        aria-label={dir === 1 ? 'Scroll right' : 'Scroll left'}
        onClick={() => nudge(dir)}
        className="flex size-8 shrink-0 items-center justify-center rounded-full border border-ink/20 bg-surface-card text-[16px] font-extrabold leading-none text-ink shadow-md cursor-pointer"
      >
        {dir === 1 ? '›' : '‹'}
      </button>
    ) : null;

  return (
    <div className={cn('flex min-w-0 items-center gap-ds-1', className)}>
      {arrow(-1, left)}
      <div
        ref={ref}
        role={role}
        aria-label={label}
        onScroll={measure}
        className={cn('flex min-w-0 flex-1 gap-ds-2 overflow-x-auto pb-ds-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', innerClassName)}
      >
        {children}
      </div>
      {arrow(1, right)}
    </div>
  );
}
