'use client';

/**
 * The app's first screens, drawn from the Figma "Sign up and Log in" set
 * (student file rwytRx6xmRHf4AMzpxAznd):
 *
 *   OB01 splash       64:6549  white wordmark on forest, shown while the app wakes
 *   OB02 intro 1      64:6574  Caribbean tutors for SEA, CSEC and CAPE
 *   OB03 intro 2      64:6647  Join a class or book 1:1 lessons
 *   OB04 intro 3      64:6734  Build a streak, one class a week
 *
 * OB02-OB04 are now one screen, a deck of tutor cards (./WelcomeDeck).
 *
 * "Get started" goes to who's-joining (RO01, /signup) and "Log in" to LG01.
 * The welcome is shown on the FIRST launch only (INTRO_SEEN_KEY); a later
 * launch signed out goes straight to log in, as the OB01 note says ("OB02 first
 * launch, or Home if logged in").
 */

import { useLayoutEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import '@/components/ui/ds-tokens.css';
import { DS_ROOT_CLASS } from '@/components/ui';
import { cn } from '@/lib/utils';
import { INTRO_SEEN_KEY, INTRO_SHOWN_KEY } from '@/lib/native/entry';
import Intro from './WelcomeDeck';

const SEAWEED = '#123217';
const SPLASH_MS = 1100;

export default function AppIntro() {
  const router = useRouter();
  const [phase, setPhase] = useState<'splash' | 'intro'>('splash');

  // Skipping to log in is for a fresh launch only. Coming here again, by a Back
  // button, is someone asking for the slides: show them, with no splash.
  useLayoutEffect(() => {
    let again = false;
    try {
      again =
        new URLSearchParams(window.location.search).has('intro') ||
        window.sessionStorage.getItem(INTRO_SHOWN_KEY) === '1';
    } catch {
      /* private mode */
    }
    if (again) {
      setPhase('intro');
      return;
    }
    const t = window.setTimeout(() => {
      let seen = false;
      try {
        window.sessionStorage.setItem(INTRO_SHOWN_KEY, '1');
        seen = window.localStorage.getItem(INTRO_SEEN_KEY) === '1';
      } catch {
        /* private mode: show the intro */
      }
      if (seen) router.replace('/login');
      else setPhase('intro');
    }, SPLASH_MS);
    return () => window.clearTimeout(t);
  }, [router]);

  if (phase === 'splash') return <Splash />;
  return <Intro />;
}

/* ─── OB01 ─── */

function Splash() {
  return (
    <div
      className={cn(DS_ROOT_CLASS, 'flex min-h-[100dvh] items-center justify-center')}
      style={{ background: SEAWEED }}
      role="status"
      aria-label="iTutor is loading"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/itutor-logo-on-dark.png" alt="iTutor" width={196} height={47} className="block h-[47px] w-[196px] object-contain" />
    </div>
  );
}
