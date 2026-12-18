'use client';

/**
 * Phase 1 of the Welcome back flow: four beats (Arrive, Greet, Tease, Invite).
 *
 * PLACEHOLDER MOTION. Each beat cross-fades with a small lift; the real animation
 * (mark pop, bouncing words, orbiting icons, sparkles) waits for the references and
 * the mark-or-character decision. The timing, the skip and the reduced-motion rule
 * are final, so the real motion can replace only what is drawn.
 *
 * - Tapping anywhere jumps to the last beat, so a returning user is never held up.
 * - With reduced motion on, beats cross-fade with no movement. The words are the same.
 * - The button is a real button and takes focus when it appears.
 */

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AuthButton, Wordmark } from '@/components/auth/v2/AuthKit';
import { BEATS, greetingText, LAST_BEAT, msUntilNextBeat, type BeatId } from '@/lib/welcome/beats';

export default function WelcomeIntro({ firstName, onContinue }: { firstName: string | null; onContinue: () => void }) {
  const reduce = useReducedMotion();
  const [beat, setBeat] = useState<BeatId>('arrive');
  const startedAt = useRef<number>(Date.now());
  const buttonWrap = useRef<HTMLDivElement | null>(null);

  // Play the beats on their timings. The next beat is scheduled from the clock, not
  // chained from the last timeout, so a slow device does not stretch the whole thing.
  useEffect(() => {
    if (beat === LAST_BEAT) return;
    const wait = msUntilNextBeat(beat, Date.now() - startedAt.current);
    if (wait === null) return;
    const i = BEATS.findIndex((b) => b.id === beat);
    const t = setTimeout(() => setBeat(BEATS[i + 1].id), wait);
    return () => clearTimeout(t);
  }, [beat]);

  useEffect(() => {
    if (beat === LAST_BEAT) buttonWrap.current?.querySelector('button')?.focus();
  }, [beat]);

  const fade = reduce
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.25 } }
    : {
        initial: { opacity: 0, y: 14 },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: -10 },
        transition: { duration: 0.3 },
      };

  return (
    // Tap-to-skip is a convenience for pointer users; keyboard users get the same
    // result from the timeline, and the button below is reachable once it shows.
    <div
      className="flex min-h-[70dvh] flex-col md:min-h-[60dvh] md:justify-center md:gap-10"
      onClick={() => {
        if (beat !== LAST_BEAT) setBeat(LAST_BEAT);
      }}
    >
      <div className="flex flex-1 items-center justify-center md:flex-none" aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          {beat === 'arrive' ? (
            <motion.div key="arrive" {...fade} className="text-center">
              <Wordmark />
            </motion.div>
          ) : null}
          {beat === 'greet' ? (
            <motion.div key="greet" {...fade} className="text-center">
              <h1 className="font-display text-[34px] font-extrabold leading-[1.04] tracking-[-0.34px] text-ink md:text-[60px] md:tracking-[-0.8px]">{greetingText(firstName)}</h1>
            </motion.div>
          ) : null}
          {beat === 'tease' || beat === 'invite' ? (
            <motion.div key="tease" {...fade} className="text-center">
              <p className="text-[16px] leading-[1.35] text-ink-muted md:text-[24px]">A lot has changed since you’ve been gone.</p>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
      <div className="min-h-[64px] md:mx-auto md:w-full md:max-w-[360px]">
        {beat === 'invite' ? (
          <motion.div {...fade} ref={buttonWrap}>
            {/* It takes focus when it appears (so a keyboard can press it), and that drew a ring round
                a button that is the only thing on the screen. No ring here; a tap shows none anyway. */}
            <AuthButton onClick={onContinue} className="focus-visible:[outline-style:none]">
              Show me
            </AuthButton>
          </motion.div>
        ) : null}
      </div>
    </div>
  );
}
