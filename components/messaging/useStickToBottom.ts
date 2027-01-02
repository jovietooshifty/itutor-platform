'use client';

/**
 * Open a chat AT its newest message, with no animated scroll (owner, 13 Dec
 * 2026: "Do not fix that, just remove it").
 *
 * What went wrong before: the thread scrolled in a useEffect (after paint, so
 * the top flashed first) through scrollIntoView / window.scrollTo, and <html>
 * carries `scroll-smooth` (app/layout.tsx), so the browser animated the trip.
 * Photos and class cards then loaded and grew the page under the animation,
 * which is why it stopped a message or two short.
 *
 * Now:
 * - the jump happens in a layout effect, before the first paint of the thread,
 *   with `behavior: 'instant'` (which overrides the html scroll-smooth);
 * - a ResizeObserver on the message list keeps a reader who is at the bottom
 *   there while late content (images, cards) grows it;
 * - "at the bottom" is tracked from scroll events, so a reader who scrolled up
 *   to read history is left alone when a new message arrives.
 *
 * Works on a scrolling pane (wide layouts: pass `paneRef`) or on the window
 * (phone thread, where the page itself scrolls).
 */

import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/** Within this many px of the bottom counts as "at the bottom". */
const NEAR_BOTTOM_PX = 120;

// useLayoutEffect warns during server rendering; these screens are client
// components, but the guard keeps the hook safe to import anywhere.
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** Scroll the window with no animation, whatever <html>'s scroll-behavior says. */
export function scrollWindowInstant(top: number) {
  window.scrollTo({ top, left: 0, behavior: 'instant' as ScrollBehavior });
}

export function useStickToBottom({
  paneRef,
  threadKey,
  ready,
  lastId,
  layoutKey,
}: {
  /** The scrolling pane on wide layouts; when it is not mounted the window scrolls. */
  paneRef?: RefObject<HTMLElement | null>;
  /** The open conversation. A new one always opens at the bottom. */
  threadKey: string | null;
  /** True once the thread's messages are on screen (not loading). */
  ready: boolean;
  /** The newest message's id: a new one keeps a reader at the bottom there. */
  lastId: string | null;
  /** Anything that swaps the layout (phone ↔ wide), so listeners re-attach. */
  layoutKey?: unknown;
}) {
  const pinned = useRef(true);

  const jump = useCallback(() => {
    const pane = paneRef?.current ?? null;
    if (pane) {
      // scroll-behavior is not inherited, so a pane scrolls instantly.
      pane.scrollTop = pane.scrollHeight;
    } else if (typeof window !== 'undefined') {
      scrollWindowInstant(document.documentElement.scrollHeight);
    }
  }, [paneRef]);
  const jumpRef = useRef(jump);
  jumpRef.current = jump;

  // A newly opened thread starts pinned to the bottom.
  useIsoLayoutEffect(() => {
    pinned.current = true;
  }, [threadKey]);

  // Before paint: on open, when loading finishes, and when a new message
  // lands while the reader is at the bottom.
  useIsoLayoutEffect(() => {
    if (!threadKey || !ready) return;
    if (pinned.current) jump();
  }, [threadKey, ready, lastId, layoutKey, jump]);

  // Is the reader at the bottom?
  useEffect(() => {
    if (!threadKey) return;
    const pane = paneRef?.current ?? null;
    const target: HTMLElement | Window = pane ?? window;
    const onScroll = () => {
      const distance = pane
        ? pane.scrollHeight - pane.scrollTop - pane.clientHeight
        : document.documentElement.scrollHeight - window.scrollY - window.innerHeight;
      pinned.current = distance < NEAR_BOTTOM_PX;
    };
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => target.removeEventListener('scroll', onScroll);
  }, [threadKey, ready, layoutKey, paneRef]);

  // The phone keyboard takes the bottom of the screen: a pinned reader keeps
  // the newest message above it.
  useEffect(() => {
    if (!threadKey) return;
    const onResize = () => {
      if (pinned.current) jumpRef.current();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [threadKey]);

  // Late growth (photos, class cards) keeps a pinned reader at the bottom.
  const observer = useRef<ResizeObserver | null>(null);
  const contentRef = useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (pinned.current) jumpRef.current();
    });
    ro.observe(el);
    observer.current = ro;
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);

  /** Call before sending: your own message always brings you to the bottom. */
  const pin = useCallback(() => {
    pinned.current = true;
  }, []);

  /** Call before prepending older messages, so the reader is not yanked down. */
  const unpin = useCallback(() => {
    pinned.current = false;
  }, []);

  return { contentRef, pin, unpin, jump };
}
