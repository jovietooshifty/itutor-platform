'use client';

/**
 * The app's first screens, drawn from the Figma "Sign up and Log in" set
 * (student file rwytRx6xmRHf4AMzpxAznd):
 *
 *   OB01 splash       64:6549  ./LaunchScreen, shown while the app wakes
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
import { INTRO_SEEN_KEY, INTRO_SHOWN_KEY } from '@/lib/native/entry';
import LaunchScreen from './LaunchScreen';
import Intro from './WelcomeDeck';

export default function AppIntro() {
  const router = useRouter();
  // False until it is known whether this launch shows the welcome screen or log in.
  const [showIntro, setShowIntro] = useState(false);

  // Skipping to log in is for a fresh launch only. Coming here again, by a Back
  // button, is someone asking for the welcome screen.
  useLayoutEffect(() => {
    let again = false;
    let seen = false;
    try {
      again =
        new URLSearchParams(window.location.search).has('intro') ||
        window.sessionStorage.getItem(INTRO_SHOWN_KEY) === '1';
      window.sessionStorage.setItem(INTRO_SHOWN_KEY, '1');
      seen = window.localStorage.getItem(INTRO_SEEN_KEY) === '1';
    } catch {
      /* private mode: show the welcome screen */
    }
    if (!again && seen) router.replace('/login');
    else setShowIntro(true);
  }, [router]);

  return showIntro ? <Intro /> : <LaunchScreen />;
}
