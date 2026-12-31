/**
 * The app draws edge to edge (viewport-fit=cover, and Android 15+ gives no way
 * out of that), so the clock and the system buttons sit ON the page. A screen
 * outside NewUiShell needs both of these:
 *
 * - SAFE_AREA_PADDING on its outermost element, so nothing starts or ends under
 *   a system bar;
 * - <SystemBarBackdrop>, if it scrolls as a page, so nothing scrolls under one.
 *
 * Both measure zero in an ordinary browser tab. Outermost elements use
 * min-h-[100dvh] with the column inside on flex-1, so the padding does not make
 * a short page scroll.
 */
import { cn } from '@/lib/utils';

export const SAFE_AREA_PADDING =
  'pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)]';

const STRIP = 'pointer-events-none fixed inset-x-0 z-40';

/** Page-coloured strips behind the status bar and the system buttons. */
export function SystemBarBackdrop({
  className,
  topClassName,
  edge = 'both',
}: {
  /** The page's background class. */
  className: string;
  /** When the top of the screen is a different colour from the page. */
  topClassName?: string;
  /** NewUiShell's header already covers the top. */
  edge?: 'both' | 'bottom';
}) {
  return (
    <>
      {edge === 'both' ? (
        <div aria-hidden className={cn(STRIP, 'top-0 h-[env(safe-area-inset-top,0px)]', className, topClassName)} />
      ) : null}
      <div aria-hidden className={cn(STRIP, 'bottom-0 h-[env(safe-area-inset-bottom,0px)]', className)} />
    </>
  );
}
