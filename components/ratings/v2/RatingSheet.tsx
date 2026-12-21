'use client';

/**
 * RatingSheet — the bottom sheet the rating flows open in (class page, Home
 * prompt, My ratings).
 *
 * Why not the shared parent/v2 Sheet: its scrim is a child of a box sized to
 * the visual viewport, so on phones the strip under the status bar stayed
 * uncovered (owner, 13 Dec 2026: "the backdrop must cover the whole screen").
 * Here the fixed, full-screen element carries the scrim colour itself and
 * reaches into the safe area, and the browser's theme colour is dimmed to
 * match while the sheet is open (Android Chrome and iOS Safari paint the
 * status-bar strip from it). Everything else (handle, title row with a close
 * button, Escape, scroll lock, portal) behaves like Sheet.
 */

import { useEffect, type ReactNode } from 'react';
import { X } from '@phosphor-icons/react';
import { DsPortal } from '@/components/ui/DsPortal';
import { cn } from '@/lib/utils';

/** ink (#0d2318) at 40% over the page colour (242 244 239): the scrim as one opaque colour. */
const DIMMED_THEME = '#96a099';

export function RatingSheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Dim the status-bar strip with the scrim. Restore whatever was there.
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const created = !meta;
    const before = meta?.getAttribute('content') ?? null;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', DIMMED_THEME);

    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
      if (created) meta?.remove();
      else if (before !== null) meta?.setAttribute('content', before);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <DsPortal>
      <div
        className="fixed inset-x-0 bottom-0 z-[60] flex items-end justify-center overscroll-contain md:items-center md:p-ds-8"
        // Reaches above the layout viewport's top into the status-bar inset,
        // so nothing behind the sheet shows undimmed.
        style={{ top: 'calc(-1 * env(safe-area-inset-top, 0px))', backgroundColor: 'rgb(13 35 24 / 0.4)' }}
      >
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute inset-0 cursor-default touch-none border-0 bg-transparent"
        />
        <div
          role="dialog"
          aria-modal="true"
          aria-label={typeof title === 'string' ? title : undefined}
          className={cn(
            'relative flex max-h-[min(88dvh,calc(var(--vv-h,100dvh)-12px))] w-full max-w-[430px] flex-col md:max-w-[480px]',
            'rounded-t-ds-card md:rounded-ds-card bw-hair border-border bg-surface-card'
          )}
        >
          <span className="mx-auto mt-ds-2 block h-[4px] w-[36px] shrink-0 rounded-ds-full bg-line-soft md:hidden" aria-hidden />
          <div className="flex items-start gap-ds-3 px-ds-card pb-ds-2 pt-ds-2 md:pt-ds-card">
            <h2 className="m-0 min-w-0 flex-1 pt-[6px] font-display text-[20px] font-extrabold leading-[24px] text-ink">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="ds-press -mr-ds-2 flex size-11 shrink-0 items-center justify-center rounded-ds-sm border-0 bg-transparent text-ink cursor-pointer"
            >
              <X size={20} weight="bold" aria-hidden />
            </button>
          </div>
          <div className="flex flex-col gap-ds-3 overflow-y-auto overscroll-contain px-ds-card pb-[max(16px,env(safe-area-inset-bottom))]">
            {children}
          </div>
        </div>
      </div>
    </DsPortal>
  );
}

export default RatingSheet;
