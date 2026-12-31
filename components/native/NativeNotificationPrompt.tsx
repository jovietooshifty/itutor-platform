'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';
import { isNativeApp } from '@/lib/native/platform';
import { NOTIFY_ASKED_KEY } from '@/lib/native/entry';
import { getPushPermission, registerNativePushToken } from '@/lib/native/push';

/** The three signed-in homes. The prompt waits for one so it never interrupts a form. */
const HOMES = ['/student/dashboard', '/parent/dashboard', '/tutor/dashboard'];

/**
 * Shows the "Never miss a class" screen (OB11) once, the first time a signed-in
 * person reaches their home in the app, if the device has not yet decided about
 * notifications. That is right after sign-up or log-in, which is where the
 * Figma set puts it.
 *
 * Not shown when the OS already answered (allowed or blocked), when it was shown
 * before (NOTIFY_ASKED_KEY), or in a browser. Renders nothing.
 */
export default function NativeNotificationPrompt() {
  const pathname = usePathname();
  const router = useRouter();
  const checked = useRef(false);

  useEffect(() => {
    if (checked.current || !isNativeApp() || !HOMES.includes(pathname)) return;
    checked.current = true;

    (async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return;
      const permission = await getPushPermission();
      // Already allowed (Android 12 and older never ask): the token has to be
      // saved against this account, and at launch nobody may have been signed in.
      if (permission === 'granted') {
        await registerNativePushToken();
        return;
      }
      if (permission !== 'prompt') return;
      let asked = false;
      try {
        asked = window.localStorage.getItem(NOTIFY_ASKED_KEY) === '1';
      } catch {
        /* private mode: ask, once per launch */
      }
      if (!asked) router.push(`/app/notifications?next=${encodeURIComponent(pathname)}`);
    })().catch(() => {
      /* never block the home screen on this */
    });
  }, [pathname, router]);

  return null;
}
