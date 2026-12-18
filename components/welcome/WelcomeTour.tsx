'use client';

/**
 * Phase 3 of the Welcome back flow: the spotlight tour. Mounted once in NewUiShell, so
 * it is on every page of all three roles and does nothing unless a tour is running
 * (lib/welcome/tour.ts keeps that in sessionStorage).
 *
 * For the current stop it takes the user to the stop's page, waits for its target to
 * be on screen, dims everything else and points a card at it. The target is the first
 * VISIBLE match, because the phone tab bar and the side navigation are both in the page
 * and CSS hides one of them. No target: the card shows centred. A stop marked
 * `onlyIfTarget` is skipped when its target never appears.
 *
 * PLACEHOLDER MOTION: the spotlight and card fade and slide. The per-stop animations in
 * the spec (pulses, sliding tabs, the shield) wait for the references. With reduced
 * motion on, nothing moves.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { motion, useReducedMotion } from 'framer-motion';
import { HOME } from '@/lib/welcome/home';
import { endTour, nextStopIndex, readTour, resolveStop, saveTourIndex, stopsFor, type TourState, type TourStop } from '@/lib/welcome/tour';

type Box = { top: number; left: number; width: number; height: number };

const PREFER_MS = 700; // how long a page's own marker gets before a nav fallback is used
const GIVE_UP_MS = 3000;
const GIVE_UP_DATA_MS = 5000; // a stop that waits on the page's own data (a class card) gets longer before it is skipped
const PAD = 6;

function visibleBox(selector: string): { el: Element; box: Box } | null {
  for (const el of Array.from(document.querySelectorAll(selector))) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return { el, box: { top: r.top, left: r.left, width: r.width, height: r.height } };
  }
  return null;
}

/**
 * The spotlight ring: the target plus padding, but never past the screen edge. A tab at
 * the edge of the bar (Profile) would otherwise have its ring cut off by the screen.
 */
function ring(box: Box, vw: number, vh: number) {
  const edge = 3;
  const left = Math.max(edge, box.left - PAD);
  const top = Math.max(edge, box.top - PAD);
  const right = Math.min(vw - edge, box.left + box.width + PAD);
  const bottom = Math.min(vh - edge, box.top + box.height + PAD);
  return { top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

export default function WelcomeTour() {
  const pathname = usePathname();
  const router = useRouter();
  const reduce = useReducedMotion();
  const [tour, setTour] = useState<TourState | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [ready, setReady] = useState(false);
  const targetEl = useRef<Element | null>(null);
  const pushedFor = useRef<string | null>(null);

  // Read progress on mount and whenever the page changes (the flow starts the tour, then navigates).
  useEffect(() => {
    setTour(readTour(window.sessionStorage));
  }, [pathname]);

  // The side navigation shows from 768px; below that the tour is on a phone.
  const isPhone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;
  const stops: TourStop[] = tour ? stopsFor(tour.role, { reverify: tour.reverify }) : [];
  const rawStop = tour ? stops[tour.index] : undefined;
  const stop = rawStop ? resolveStop(rawStop, isPhone()) : undefined;

  const go = useCallback(
    (index: number | null) => {
      if (!tour) return;
      setReady(false);
      setBox(null);
      targetEl.current = null;
      if (index === null) {
        endTour(window.sessionStorage);
        setTour(null);
        return;
      }
      saveTourIndex(window.sessionStorage, tour, index);
      setTour({ ...tour, index });
    },
    [tour]
  );

  // Get to the stop's page, then find its target.
  useEffect(() => {
    if (!tour || !stop) return;
    const onPage = !stop.route || pathname === stop.route || pathname?.startsWith(`${stop.route}/`);
    if (!onPage) {
      const key = `${tour.index}:${stop.route}`;
      if (pushedFor.current !== key) {
        pushedFor.current = key;
        router.push(stop.route as string);
      }
      return;
    }

    let cancelled = false;
    const started = Date.now();
    const tick = () => {
      if (cancelled) return;
      const elapsed = Date.now() - started;
      let best: { index: number; el: Element; box: Box } | null = null;
      for (let i = 0; i < stop.targets.length; i++) {
        const hit = visibleBox(stop.targets[i]);
        if (hit) {
          best = { index: i, ...hit };
          break;
        }
      }
      if (best && (best.index === 0 || elapsed >= PREFER_MS)) {
        targetEl.current = best.el;
        const el = best.el;
        const r = el.getBoundingClientRect();
        if (r.top < 70 || r.bottom > window.innerHeight - 70) {
          // Jump (no smooth scroll to wait for), then measure on the next frame so the
          // spotlight never lands where the target WAS.
          el.scrollIntoView({ block: 'center', behavior: 'auto' });
          requestAnimationFrame(() => {
            if (cancelled) return;
            const r2 = el.getBoundingClientRect();
            setBox({ top: r2.top, left: r2.left, width: r2.width, height: r2.height });
            setReady(true);
          });
          return;
        }
        setBox(best.box);
        setReady(true);
        return;
      }
      if (!best && elapsed >= (stop.onlyIfTarget ? GIVE_UP_DATA_MS : GIVE_UP_MS)) {
        if (stop.onlyIfTarget) {
          go(nextStopIndex(stops, tour.index));
        } else {
          setBox(null);
          setReady(true);
        }
        return;
      }
      setTimeout(tick, 80);
    };
    tick();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tour?.index, tour?.role, pathname]);

  // Done on the last card. A tutor lands on Home, where anything that was held back
  // during the tour (the end-date prompt) is waiting.
  const finish = useCallback(() => {
    const role = tour?.role;
    go(null);
    if (role === 'tutor' && pathname !== HOME.tutor) router.push(HOME.tutor);
  }, [go, pathname, router, tour?.role]);

  // Keep the spotlight on its target while the page scrolls or resizes.
  useLayoutEffect(() => {
    if (!ready || !targetEl.current) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = targetEl.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        setBox({ top: r.top, left: r.left, width: r.width, height: r.height });
      });
    };
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update);
    };
  }, [ready, tour?.index]);

  useEffect(() => {
    if (!tour) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') go(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tour, go]);

  // While a card is up, warm the next stop's page so Next does not wait for it to load.
  useEffect(() => {
    if (!ready || !tour) return;
    const phone = window.matchMedia('(max-width: 767px)').matches;
    const nextStop = stopsFor(tour.role, { reverify: tour.reverify })[tour.index + 1];
    const route = nextStop ? resolveStop(nextStop, phone).route : null;
    if (route) router.prefetch(route);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, tour?.index]);

  const nextRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (ready) nextRef.current?.focus();
  }, [ready, tour?.index]);

  if (!tour || !stop || !ready) return null;

  const isLast = nextStopIndex(stops, tour.index) === null;
  const move = reduce ? 0 : 0.15;

  // The card goes below the target if it fits, else above it; centred with no target.
  const cardWidth = Math.min(320, (typeof window !== 'undefined' ? window.innerWidth : 360) - 24);
  const vh = typeof window !== 'undefined' ? window.innerHeight : 700;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 360;
  let cardStyle: React.CSSProperties = { width: cardWidth, left: '50%', top: '50%', transform: 'translate(-50%, -50%)' };
  if (box) {
    const left = Math.min(Math.max(box.left + box.width / 2 - cardWidth / 2, 12), vw - cardWidth - 12);
    const below = box.top + box.height + PAD + 12 + 190 < vh;
    cardStyle = below
      ? { width: cardWidth, left, top: box.top + box.height + PAD + 12 }
      : { width: cardWidth, left, top: box.top - PAD - 12, transform: 'translateY(-100%)' };
  }

  return (
    <div className="fixed inset-0 z-[1000]" role="dialog" aria-modal="true" aria-label="Tour of what has changed" data-no-scroll-lock>
      {box ? (
        <motion.div
          aria-hidden
          initial={false}
          animate={ring(box, vw, vh)}
          transition={{ duration: move }}
          className="pointer-events-none absolute rounded-[10px]"
          style={{ boxShadow: '0 0 0 9999px rgba(12, 18, 14, 0.62)', outline: '2px solid #199356' }}
        />
      ) : (
        <div aria-hidden className="absolute inset-0 bg-[rgba(12,18,14,0.62)]" />
      )}
      {/* The placement transform lives on this plain wrapper: framer-motion owns the
          transform of the element it animates and would overwrite it. */}
      <div className="absolute" style={cardStyle}>
      <motion.div
        key={stop.id}
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: move }}
        className="rounded-[12px] bg-white p-4 text-ink shadow-2xl"
      >
        <p className="m-0 text-[12px] font-extrabold uppercase tracking-[0.08em] text-ink-muted">
          {tour.index + 1} of {stops.length}
        </p>
        <h2 className="m-0 mt-1 text-[18px] font-extrabold leading-[1.25]">{stop.title}</h2>
        <p className="m-0 mt-1 text-[15px] leading-[1.45] text-ink-muted">{stop.body}</p>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={() => go(null)}
            className="min-h-[44px] cursor-pointer border-0 bg-transparent px-1 text-[14px] font-bold text-ink-muted underline"
          >
            Skip tour
          </button>
          <span className="flex-1" />
          {tour.index > 0 ? (
            <button
              type="button"
              onClick={() => go(tour.index - 1)}
              className="min-h-[44px] cursor-pointer rounded-[8px] border border-border-strong bg-transparent px-3 text-[15px] font-extrabold"
            >
              Back
            </button>
          ) : null}
          <button
            ref={nextRef}
            type="button"
            onClick={() => (isLast ? finish() : go(nextStopIndex(stops, tour.index)))}
            className="min-h-[44px] cursor-pointer rounded-[8px] border-0 bg-ink px-4 text-[15px] font-extrabold text-on-ink"
          >
            {isLast ? 'Done' : 'Next'}
          </button>
        </div>
      </motion.div>
      </div>
    </div>
  );
}
