'use client';

/**
 * InfoTip — a small (i) button that opens a short explanation under it.
 *
 * It replaces a "What these mean" list at the foot of a screen: the explanation sits next to the
 * thing it explains. It is a tap-to-open note, not a hover tooltip, so it works on a phone.
 *
 * THE CARD AROUND IT MUST BE `relative`. The note is positioned against that card (left to right
 * edge, under the heading), so it never runs off the side of a narrow screen. Tap the button
 * again, tap anywhere else, or press Escape to close it.
 */

import { useEffect, useId, useState, type ReactNode } from 'react';
import { Info } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';

export interface InfoTipProps {
  /** What the note explains. Names the button for screen readers: "What does {label} mean?" */
  label: string;
  children: ReactNode;
  className?: string;
}

export function InfoTip({ label, children, className }: InfoTipProps) {
  const [open, setOpen] = useState(false);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.(`[data-infotip="${id}"]`)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, id]);

  return (
    <>
      <button
        type="button"
        data-infotip={id}
        aria-label={`What does ${label} mean?`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        // 18px of icon in a 44px target; the negative margin keeps the row as tall as the text.
        className={cn(
          'ds-press -m-[13px] inline-flex size-[44px] shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-ink-muted',
          'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-offset-[-6px] focus-visible:outline-ink',
          open && 'text-ink',
          className
        )}
      >
        <Info size={18} weight={open ? 'fill' : 'bold'} aria-hidden />
      </button>
      {open ? (
        <div
          id={id}
          role="note"
          data-infotip={id}
          className="absolute inset-x-ds-2 top-full z-20 mt-[2px] rounded-ds-sm bw-hair border-ink bg-surface-card p-ds-3 text-[13px] font-normal leading-[18px] text-ink shadow-[0_3px_0_rgb(var(--ds-ink))]"
        >
          {children}
        </div>
      ) : null}
    </>
  );
}

export default InfoTip;
