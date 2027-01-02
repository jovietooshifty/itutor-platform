'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { isNativeApp, getNativePlatform } from '@/lib/native/platform';
import { resolveNativeAuthCallback } from '@/lib/native/oauth';
import { getPushPermission, registerNativePushToken } from '@/lib/native/push';
import { isDarkScreen, paintSystemBars } from '@/lib/native/systemBars';
import { NATIVE_HOME, NATIVE_INTRO } from '@/lib/native/entry';

const TOKEN_STORAGE_KEY = 'itutor_push_token_native_v1';

/** Screens with nothing behind them: Back leaves the app. */
const ROOT_SCREENS = [NATIVE_HOME, '/student/dashboard', '/parent/dashboard', '/tutor/dashboard'];

/**
 * Everything the Capacitor shell needs that the web app does not: splash,
 * status bar, the Android back button, the OAuth/deep-link hand-off and native
 * FCM registration.
 *
 * Renders nothing and does nothing in a browser, so it is safe in the root
 * layout. Capacitor plugins are imported lazily so neither they nor Firebase
 * reach the web bundle.
 */
export default function NativeAppBridge() {
  const router = useRouter();

  useEffect(() => {
    if (!isNativeApp()) return;

    const platform = getNativePlatform();
    const cleanups: Array<() => void> = [];
    let cancelled = false;

    const register = async (handle: Promise<{ remove: () => void }>) => {
      const listener = await handle;
      if (cancelled) listener.remove();
      else cleanups.push(() => listener.remove());
    };

    const run = async () => {
      const [{ App }, { StatusBar, Style }, { SplashScreen }] = await Promise.all([
        import('@capacitor/app'),
        import('@capacitor/status-bar'),
        import('@capacitor/splash-screen'),
      ]);

      // The app is a light surface; keep the clock, the battery and the system
      // buttons dark on it. StatusBar only reaches the top bar, so a phone in
      // dark mode drew white buttons on our pale pages: SystemBars sets both.
      try {
        await SystemBars.setStyle({ style: SystemBarsStyle.Light });
      } catch {
        // An older build of the app without the SystemBars plugin.
      }
      try {
        await StatusBar.setStyle({ style: Style.Light });
        if (platform === 'android') {
          await StatusBar.setBackgroundColor({ color: '#ffffff' });
        }
      } catch {
        // Not fatal — some Android skins reject the colour call.
      }

      // The keyboard plugin hides the bar with the arrows and the tick unless
      // told not to; keep it.
      if (platform === 'ios') {
        try {
          const { Keyboard } = await import('@capacitor/keyboard');
          await Keyboard.setAccessoryBarVisible({ isVisible: true });
        } catch {
          // An older build of the app without the Keyboard plugin.
        }
      }

      // Hand off from the native splash once React has painted.
      try {
        await SplashScreen.hide();
      } catch {
        /* already hidden */
      }

      // A dark screen may already be up, and the calls above are for pale ones.
      if (isDarkScreen()) await paintSystemBars();

      // Android's hardware/gesture back should walk the web history and only
      // leave the app at the first page, matching every other Android app.
      await register(
        App.addListener('backButton', ({ canGoBack }) => {
          const { pathname } = window.location;
          // The intro slides and the signed-in home are where the app starts.
          if (ROOT_SCREENS.includes(pathname)) App.exitApp();
          // Behind log in is the intro, never the account that just signed out.
          else if (pathname === '/login') window.location.replace(NATIVE_INTRO);
          else if (canGoBack && window.history.length > 1) window.history.back();
          else App.exitApp();
        })
      );

      // OAuth returns, plus any myitutor.com link opened from outside the app.
      await register(
        App.addListener('appUrlOpen', async ({ url }) => {
          try {
            if (url.startsWith('com.myitutor.app://')) {
              const next = await resolveNativeAuthCallback(url);
              // A full navigation, not router.push: /auth/callback is a route
              // handler, which the client router cannot reach.
              if (next) window.location.assign(next);
              return;
            }
            if (url.startsWith('https://myitutor.com')) {
              const { pathname, search } = new URL(url);
              router.push(`${pathname}${search}`);
            }
          } catch (error) {
            console.error('[native] deep link failed', error);
          }
        })
      );

      await setUpPush(register, router, platform);
    };

    run().catch((error) => console.error('[native] bridge failed to start', error));

    return () => {
      cancelled = true;
      cleanups.forEach((remove) => remove());
    };
  }, [router]);

  return null;
}

/**
 * Native FCM. Tokens go to the same /api/push-tokens/register route the web
 * uses, tagged with the real platform so the sender picks the right payload.
 */
async function setUpPush(
  register: (handle: Promise<{ remove: () => void }>) => Promise<void>,
  router: ReturnType<typeof useRouter>,
  platform: 'ios' | 'android' | null
) {
  if (!platform) return;

  const { FirebaseMessaging } = await import('@capacitor-firebase/messaging');

  // Tapping a notification should land on the thing it is about.
  await register(
    FirebaseMessaging.addListener('notificationActionPerformed', (event) => {
      // Senders disagree on the name: the Supabase function sends `url` and
      // `deep_link`, so reading only `link` left every tap on the home screen.
      const data = (event.notification?.data ?? {}) as Record<string, unknown>;
      const link = data.link ?? data.url ?? data.deep_link;
      if (typeof link === 'string' && link.startsWith('/') && !link.startsWith('//')) router.push(link);
    })
  );

  // Do NOT ask for permission here. The system dialog is raised from the
  // "Never miss a class" screen (OB11, /app/notifications), once the person has
  // seen why; see components/native/NativeNotificationPrompt. A device that has
  // already said yes just registers its token.
  if ((await getPushPermission()) === 'granted') await registerNativePushToken();
}
