'use client';

import { useSyncExternalStore } from 'react';
import { isIOSApp } from '@/lib/native/platform';

const subscribe = () => () => {};

/**
 * True inside the iPhone app. False on the server, on the website and on Android.
 *
 * Used to hide Google sign-in there: offering it would oblige the iPhone app to
 * offer an equivalent such as Apple sign-in (App Store guideline 4.8).
 */
export function useIsIOSApp(): boolean {
  return useSyncExternalStore(subscribe, isIOSApp, () => false);
}
