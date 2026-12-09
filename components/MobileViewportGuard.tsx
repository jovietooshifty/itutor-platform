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
        if (!isEditable(document.activeElement)) delete html.dataset.kbd;
      }, 120);
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);

    // 1b. Lift: iOS keeps the layout viewport full height under the keyboard, so
    // a `sticky bottom-0` bar sits below it. Publish how far the visual viewport
    // bottom is above the layout bottom; `.kbd-lift` translates by it.
    const vv = window.visualViewport;
    const setOffset = () => {
      const off = vv ? Math.max(0, window.innerHeight - (vv.offsetTop + vv.height)) : 0;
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
    let raf = 0;
    let locked = false;
    const sync = () => {
      raf = 0;
      const open = !!document.querySelector(OVERLAY);
      if (open === locked) return;
      locked = open;
      html.style.overflow = open ? 'hidden' : '';
      document.body.style.overflow = open ? 'hidden' : '';
      html.style.overscrollBehavior = open ? 'none' : '';
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(sync);
    };
    const mo = new MutationObserver(schedule);
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'role', 'aria-modal'] });
    sync();

    // 3. Sideways pan
    let sx = 0;
    let sy = 0;
    let free = false;
    const scrollsX = (el: Element | null): boolean => {
      for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
        const s = getComputedStyle(n);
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
    if (coarse) {
      document.addEventListener('touchstart', onStart, { passive: true });
      document.addEventListener('touchmove', onMove, { passive: false });
    }

    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('touchstart', onStart);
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
