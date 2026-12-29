'use client';

import { useLayoutEffect } from 'react';
import { isNativeApp } from '@/lib/native/platform';
import { NATIVE_HOME } from '@/lib/native/entry';

/**
 * The Capacitor bridge objects, present before any page script runs. Checked
 * inline so an app build without the user-agent marker leaves this page while
 * the HTML is still being read, before anything of it is drawn.
 */
const BEFORE_PAINT = `if(window.androidBridge||(window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.bridge)){document.documentElement.style.visibility='hidden';window.location.replace('${NATIVE_HOME}')}`;

/**
 * The marketing landing page is not the app's first screen. Builds that carry
 * the user-agent marker are redirected by middleware before this renders; the
 * two checks here cover builds shipped without it: the inline one on a full
 * page load, the effect when the app navigates to `/` without reloading.
 * `replace`, so Back never returns to it.
 *
 * Shows nothing, and does nothing in a browser.
 */
export default function NativeHomeRedirect() {
  useLayoutEffect(() => {
    if (!isNativeApp()) return;
    document.documentElement.style.visibility = 'hidden';
    window.location.replace(NATIVE_HOME);
  }, []);
  return <script dangerouslySetInnerHTML={{ __html: BEFORE_PAINT }} />;
}
