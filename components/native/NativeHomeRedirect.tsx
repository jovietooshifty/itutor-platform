'use client';

import { useLayoutEffect } from 'react';
import { isNativeApp } from '@/lib/native/platform';
import { NATIVE_HOME } from '@/lib/native/entry';

/**
 * The marketing landing page is not the app's first screen. Builds that carry
 * the user-agent marker are redirected by middleware before this renders, and a
 * full page load on an older build leaves from the root layout
 * (APP_LEAVES_LANDING). This covers the app navigating to `/` without reloading.
 * `replace`, so Back never returns to it.
 *
 * Renders nothing, and does nothing in a browser.
 */
export default function NativeHomeRedirect() {
  useLayoutEffect(() => {
    if (!isNativeApp()) return;
    document.documentElement.style.visibility = 'hidden';
    window.location.replace(NATIVE_HOME);
  }, []);
  return null;
}
