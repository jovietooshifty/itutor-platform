'use client';

/**
 * UnsavedBar — "Unsaved changes · Discard · Save", one compact line.
 *
 * Rebuilt 13 Dec 2026 from the owner's phone screenshots. The old bar was
 * `sticky bottom-4` inside the page: with the keyboard open it floated mid
 * screen over the form's own buttons, its copy wrapped to four lines, and
 * once the keyboard closed it sat on top of the tab bar and hid its icons.
 *
 * Now:
 * - FIXED, portalled out of the page (DsPortal keeps the design tokens), so no
 *   transformed ancestor can trap it mid-page;
 * - its bottom edge is measured from the shell's bottom bar (the phone tab
 *   bar and anything pinned above it), so it always sits directly ABOVE the
 *   nav, never over it, and clears the safe area on phones without a nav;
 * - hidden while the on-screen keyboard is open (`kbd-hide`, set by
 *   MobileViewportGuard): typing needs the room, and the bar returns the
 *   moment the keyboard closes. Leaving the page is still guarded by
 *   useUnsavedGuard;
 * - a spacer of its own height in the page flow while it shows, so the last
 *   field or button on the page can always scroll clear of it;
 * - Save shows the design system's spinner while saving.
 *
 * The props are unchanged so existing callers keep working. `saveLabel` is
 * accepted but the button reads "Save": a longer label is what made it wrap.
 */

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui';
import { DsPortal } from '@/components/ui/DsPortal';

const BAR_H = 60;
const SHELL_BOTTOM = '.ds-root .kbd-lift.sticky';

/** Height of the shell's sticky bottom bar (tab bar + pinned bars), or 0. */
function shellBottomOffset(): number {
  if (typeof document === 'undefined') return 0;
  // NewUiShell's bottom container: `kbd-lift sticky bottom-0`.
  const el = document.querySelector<HTMLElement>(SHELL_BOTTOM);
  if (!el) return 0;
  const rect = el.getBoundingClientRect();
  if (rect.height <= 0) return 0;
  return Math.max(0, Math.round(window.innerHeight - rect.top));
}

export function UnsavedBar({
  dirty,
  onSave,
  onDiscard,
  saving = false,
  variant = 'primary',
}: {
  dirty: boolean;
  onSave: () => void;
  onDiscard: () => void;
  /** Accepted for older callers; the button always reads "Save". */
  saveLabel?: string;
  saving?: boolean;
  /** 'secondary' de-emphasizes the Save button — use when saving already happens automatically and this is just a manual fallback. */
  variant?: 'primary' | 'secondary';
}) {
  const show = dirty || saving;
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    if (!show) return;
    const measure = () => setOffset(shellBottomOffset());
    measure();
    const el = document.querySelector<HTMLElement>(SHELL_BOTTOM);
    const ro = typeof ResizeObserver !== 'undefined' && el ? new ResizeObserver(measure) : null;
    if (ro && el) ro.observe(el);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure);
    };
  }, [show]);

  if (!show) return null;

  return (
    <>
      {/* Room in the page flow so nothing ends up permanently under the bar. */}
      <div aria-hidden style={{ height: BAR_H + 16 }} />
      <DsPortal>
        <div
          role="region"
          aria-label="Unsaved changes"
          className="kbd-hide fixed inset-x-0 z-40 px-ds-3 md:px-ds-8"
          style={{ bottom: offset > 0 ? offset + 8 : 'calc(env(safe-area-inset-bottom, 0px) + 12px)' }}
        >
          <div className="mx-auto flex h-[60px] max-w-[720px] items-center gap-ds-2 rounded-ds-card bw-hair border-ink bg-surface-card px-ds-3 shadow-edge-ink">
            <span className="min-w-0 flex-1 truncate font-body text-[14px] font-extrabold text-ink" aria-live="polite">
              {saving ? 'Saving…' : variant === 'secondary' ? 'Saving automatically' : 'Unsaved changes'}
            </span>
            <Button variant="outline" size="sm" className="mb-0 px-ds-3" onClick={onDiscard} disabled={saving}>
              Discard
            </Button>
            <Button
              variant={variant === 'secondary' ? 'outline' : 'primary'}
              size="sm"
              className="mb-0 min-w-[84px] px-ds-3"
              onClick={onSave}
              disabled={saving}
            >
              {saving ? (
                <>
                  <DsSpinner />
                  <span className="sr-only">Saving</span>
                </>
              ) : (
                'Save'
              )}
            </Button>
          </div>
        </div>
      </DsPortal>
    </>
  );
}

/**
 * The design system's inline spinner, for a Button's saving state. The ring is
 * drawn with an inline border so tailwind-merge cannot strip its width.
 */
export function DsSpinner({ size = 16 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 animate-spin rounded-full motion-reduce:animate-none"
      style={{ width: size, height: size, border: '2px solid currentColor', borderRightColor: 'transparent' }}
    />
  );
}
