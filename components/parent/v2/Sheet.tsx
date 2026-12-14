'use client';

/**
 * Sheet — the bottom sheet every parent flow opens: approve a request, read a
 * receipt, confirm a removal, choose a child.
 *
 * The account menu and the filters sheet each built their own before this;
 * they keep working, but new sheets use this one so the grab handle, scrim,
 * Escape-to-close and scroll lock behave identically everywhere.
 *
 * Portalled through DsPortal, so it keeps the design-system tokens after
 * leaving .ds-root in the DOM.
 *
 * FULL-SCREEN SCRIM (13 Dec 2026). The scrim used to fill only the panel's
 * container, which follows the visual viewport, so on phones a bright strip
 * stayed at the top under the status bar. It is now its own fixed layer that
 * reaches past every edge (into the safe areas, at least the large viewport
 * tall), and while a sheet is open the browser's theme colour is dimmed to
 * match, for browsers that paint the status bar from it.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { DsPortal } from '@/components/ui/DsPortal';
import { X } from '@phosphor-icons/react';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** Heading. Also the dialog's accessible name. */
  title: ReactNode;
  /** Plain-text name for screen readers when `title` is not a string. */
  label?: string;
  children: ReactNode;
  /** Actions pinned under the scrolling body. */
  footer?: ReactNode;
}

// The page colour (#f2f4ef) under the 40% ink scrim (#0d2318): what the
// status-bar strip should look like while a sheet is open.
const SCRIM_THEME = '#96a099';

/**
 * Dims <meta name="theme-color"> while a sheet is open and puts it back after.
 * Nested sheets restore in reverse order because each keeps what it replaced.
 */
function useScrimThemeColor(open: boolean) {
  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]:not([media])');
    const created = !meta;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    const previous = meta.content;
    meta.content = SCRIM_THEME;
    return () => {
      if (!meta) return;
      if (created) meta.remove();
      else meta.content = previous;
    };
  }, [open]);
}

export function Sheet({ open, onClose, title, label, children, footer }: SheetProps) {
  useScrimThemeColor(open);
  // Swipe down on the handle / title row to dismiss (phones). The panel follows
  // the finger; past 90px, or a quick flick, it closes, otherwise it springs back.
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ y: number; t: number } | null>(null);
  const onDragStart = (e: React.TouchEvent) => {
    drag.current = { y: e.touches[0].clientY, t: Date.now() };
    setDragging(true);
  };
  const onDragMove = (e: React.TouchEvent) => {
    if (!drag.current) return;
    setDragY(Math.max(0, e.touches[0].clientY - drag.current.y));
  };
  const onDragEnd = () => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    const fast = d ? dragY / Math.max(1, Date.now() - d.t) > 0.6 : false;
    if (dragY > 90 || (fast && dragY > 30)) onClose();
    setDragY(0);
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <DsPortal>
      <div
        className="fixed inset-x-0 z-50 flex items-end justify-center overscroll-contain md:items-center md:p-ds-8"
        style={{ top: 'var(--vv-t, 0px)', height: 'var(--vv-h, 100dvh)' }}
      >
        {/* Fixed, not absolute: the container above follows the visual
            viewport and stops short of the status bar. The scrim reaches past
            all four edges instead, so no strip of page shows round it. */}
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="fixed inset-x-0 cursor-default touch-none border-0 bg-ink/40"
          style={{
            top: 'calc(-1 * env(safe-area-inset-top, 0px) - 1px)',
            bottom: 'calc(-1 * env(safe-area-inset-bottom, 0px) - 1px)',
            minHeight: 'calc(100lvh + env(safe-area-inset-top, 0px) + env(safe-area-inset-bottom, 0px) + 2px)',
          }}
        />
        <div
          role="dialog"
          aria-modal="true"
          aria-label={label ?? (typeof title === 'string' ? title : undefined)}
          style={dragY || dragging ? { transform: `translateY(${dragY}px)`, transition: dragging ? 'none' : 'transform 180ms ease-out' } : undefined}
          className={cn(
            'relative flex max-h-[min(88dvh,calc(var(--vv-h,100dvh)-12px))] w-full max-w-[430px] flex-col md:max-w-[480px]',
            'rounded-t-ds-card md:rounded-ds-card bw-hair border-border bg-surface-card'
          )}
        >
          {/* The handle and title row are the drag zone: touch-none keeps the
              page from scrolling under the finger. */}
          <div
            className="touch-none md:touch-auto"
            onTouchStart={onDragStart}
            onTouchMove={onDragMove}
            onTouchEnd={onDragEnd}
            onTouchCancel={onDragEnd}
          >
          <span className="mx-auto mt-ds-2 block h-[4px] w-[36px] md:hidden shrink-0 rounded-ds-full bg-line-soft" aria-hidden />
          {/* Title row with a close button: Escape and the scrim were the only
              ways out, and neither is visible on a phone. */}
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
          </div>
          <div className="flex flex-col gap-ds-3 overflow-y-auto overscroll-contain bw-t-hair border-line-soft px-ds-card pb-ds-card pt-ds-3">{children}</div>
          {footer ? (
            // Full-width actions, stacked on a phone and side by side from md.
            // The old lg:items-end shrank every button to its label and left
            // them stranded at the left of a wide dialog.
            <div className="flex flex-col gap-ds-2 bw-t-hair border-line-soft p-ds-card md:flex-row [&>*]:w-full md:[&>*]:flex-1">
              {footer}
            </div>
          ) : null}
        </div>
      </div>
    </DsPortal>
  );
}

export default Sheet;
