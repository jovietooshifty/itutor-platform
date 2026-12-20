'use client';

/**
 * MobileViewportGuard — three phone-only behaviours that the pages cannot each
 * solve alone (Dec 8 mobile review):
 *
 *  1. Keyboard open  -> <html data-kbd="open">. Sticky bottom bars (tab bar,
 *     carries `kbd-hide` and disappears. Sticky bottom bars carry `kbd-lift` and
 *     ride above the keyboard instead of floating mid-screen on iOS.
 *  2. Overlay open   -> the page behind a modal / sheet is locked, so it cannot
 *     be scrolled or tapped through while the overlay is up.
 *  3. Sideways pan   -> a single-finger horizontal drag that starts on the page
 *     itself (not inside a horizontally scrollable region) is cancelled.
 */

import { useEffect } from 'react';

const EDITABLE = 'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea, select, [contenteditable=""], [contenteditable="true"]';
const OVERLAY = '[aria-modal="true"], [role="dialog"], .fixed.inset-0';

export default function MobileViewportGuard() {
  useEffect(() => {
    const html = document.documentElement;
    const coarse = window.matchMedia('(pointer: coarse)').matches;

    // 1. Keyboard
    let blurTimer: number | undefined;
    const isEditable = (el: Element | null) => !!el && el.matches?.(EDITABLE);
    const onFocusIn = (e: FocusEvent) => {
      if (!coarse || !isEditable(e.target as Element)) return;
      window.clearTimeout(blurTimer);
      html.dataset.kbd = 'open';
    };
    const onFocusOut = () => {
      window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        if (!isEditable(document.activeElement)) {
          delete html.dataset.kbd;
          // Drop the lift now rather than waiting for the viewport to report
          // the keyboard gone, which is what made the bar float for a moment.
          html.style.setProperty('--kbd-offset', '0px');
        }
      }, 120);
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);

    // 1b. Lift: iOS keeps the layout viewport full height under the keyboard, so
    // a `sticky bottom-0` bar sits below it. Publish how far the visual viewport
    // bottom is above the layout bottom; `.kbd-lift` translates by it.
    const vv = window.visualViewport;
    const setOffset = () => {
      // Only a real keyboard counts: a pinch-zoomed page also shrinks the
      // visual viewport, and lifting the tab bar for that left it floating.
      const keyboardUp = html.dataset.kbd === 'open';
      const off = vv && keyboardUp && vv.scale <= 1.01 ? Math.max(0, window.innerHeight - (vv.offsetTop + vv.height)) : 0;
      html.style.setProperty('--kbd-offset', off > 80 ? `${Math.round(off)}px` : '0px');
      // The visible rectangle, for sheets: they size to it so the title and
      // search box stay on screen while the keyboard is up.
      if (vv) {
        html.style.setProperty('--vv-h', `${Math.round(vv.height)}px`);
        html.style.setProperty('--vv-t', `${Math.round(vv.offsetTop)}px`);
      }
    };
    vv?.addEventListener('resize', setOffset);
    vv?.addEventListener('scroll', setOffset);
    setOffset();

    // 2. Overlay scroll lock
    const isShown = (el: Element): boolean => {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.pointerEvents === 'none') return false;
      if (parseFloat(st.opacity) < 0.05) return false;
      if (el.closest('[hidden], [aria-hidden="true"], [inert]')) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return false;
      return r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    let raf = 0;
    let locked = false;
    const sync = () => {
      raf = 0;
      // Only an overlay the person can actually see counts. Panels that stay
      // mounted while closed (the Students tab keeps one payment-history panel
      // per member, faded out and offscreen) must not lock the page.
      // An overlay marked data-no-scroll-lock (the Welcome back tour) points at the page
      // behind it, so the page must stay live: locking it unsticks the tab bar.
      const candidates = Array.from(document.querySelectorAll(OVERLAY)).filter((el) => !el.closest('[data-no-scroll-lock]'));
      const open = candidates.some(isShown);
      // A panel that is sliding or fading in is not "shown" on its first frame:
      // look once more when the transition has had time to finish.
      if (!open && candidates.length && retries > 0) {
        retries--;
        window.setTimeout(schedule, 350);
      }
      // Something else (a sheet that closed out of order, a modal that
      // unmounted mid-lock) can leave the page locked with nothing on screen.
      // Once the retry above has settled, an unlocked guard with a locked page
      // means the page is stuck: free it.
      if (!open && !locked && retries === 0 && (html.style.overflow === 'hidden' || document.body.style.overflow === 'hidden')) {
        html.style.overflow = '';
        document.body.style.overflow = '';
        html.style.overscrollBehavior = '';
        return;
      }
      if (open === locked) return;
      locked = open;
      html.style.overflow = open ? 'hidden' : '';
      document.body.style.overflow = open ? 'hidden' : '';
      html.style.overscrollBehavior = open ? 'none' : '';
    };
    let retries = 0;
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(sync);
    };
    const mo = new MutationObserver(() => { retries = 1; schedule(); });
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'role', 'aria-modal'] });
    sync();

    // 3. Sideways pan
    let sx = 0;
    let sy = 0;
    let free = false;
    // Anything that reads its own touch gestures must be left alone: a range
    // slider (a drag is a sideways move, so cancelling it left one step per
    // tap) and any surface that sets touch-action: none (the photo cropper,
    // where one finger moves the image and two pinch it).
    const scrollsX = (el: Element | null): boolean => {
      if (el instanceof HTMLInputElement && el.type === 'range') return true;
      for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (s.touchAction === 'none') return true;
        if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && n.scrollWidth > n.clientWidth + 1) return true;
      }
      return false;
    };
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) { free = true; return; }
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      free = scrollsX(e.target as Element);
    };
    const onMove = (e: TouchEvent) => {
      if (free || e.touches.length !== 1 || !e.cancelable) return;
      const dx = Math.abs(e.touches[0].clientX - sx);
      const dy = Math.abs(e.touches[0].clientY - sy);
      if (dx > dy && dx > 6) e.preventDefault();
    };
    // 4. Swipe right = back. A deliberate left-to-right swipe that starts in the
    // left half of the screen, outside anything that scrolls sideways, goes back
    // one level: an open chat closes to the inbox (the page listens for
    // 'app:swipe-back' and calls preventDefault), a sub page returns to the page
    // before it. Main pages (the tab bar is showing) are left alone.
    let t0 = 0;
    let startedLeft = false;
    const onStartSwipe = (e: TouchEvent) => {
      t0 = Date.now();
      startedLeft = e.touches.length === 1 && e.touches[0].clientX < window.innerWidth * 0.5 && !free && !locked && !html.dataset.kbd;
    };
    const onEnd = (e: TouchEvent) => {
      if (!startedLeft) return;
      startedLeft = false;
      const t = e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - sx;
      const dy = Math.abs(t.clientY - sy);
      if (dx < 90 || dy > dx * 0.6 || Date.now() - t0 > 700) return;
      const ev = new CustomEvent('app:swipe-back', { cancelable: true });
      if (!window.dispatchEvent(ev)) return; // a page handled it
      const nav = document.querySelector('nav[aria-label="Main"]') as HTMLElement | null;
      const onMainPage = !!nav && getComputedStyle(nav).display !== 'none';
      if (!onMainPage && window.history.length > 1) window.history.back();
    };
    if (coarse) {
      document.addEventListener('touchstart', onStart, { passive: true });
      document.addEventListener('touchstart', onStartSwipe, { passive: true });
      document.addEventListener('touchmove', onMove, { passive: false });
      document.addEventListener('touchend', onEnd, { passive: true });
    }

    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchstart', onStartSwipe);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchmove', onMove);
      mo.disconnect();
      if (raf) cancelAnimationFrame(raf);
      html.style.overflow = '';
      document.body.style.overflow = '';
      html.style.overscrollBehavior = '';
      delete html.dataset.kbd;
      vv?.removeEventListener('resize', setOffset);
      vv?.removeEventListener('scroll', setOffset);
      html.style.removeProperty('--kbd-offset');
      html.style.removeProperty('--vv-h');
      html.style.removeProperty('--vv-t');
    };
  }, []);

  return null;
}
