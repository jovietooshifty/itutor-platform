import type { CapacitorConfig } from '@capacitor/cli';
import { KeyboardResize } from '@capacitor/keyboard';
import { NATIVE_UA_MARKER } from './lib/native/entry';

/**
 * iTutor ships as a thin native shell around the deployed web app.
 *
 * `server.url` means the app loads https://myitutor.com directly, so a Vercel
 * deploy reaches app users immediately — no store release for a web change.
 * `mobile/www` is only the fallback bundle: the offline screen Capacitor shows
 * when the device cannot reach the server.
 *
 * Point the shell at a preview build by exporting CAP_SERVER_URL before
 * `npx cap sync` (e.g. the staging alias). Never commit a non-production value.
 */
const serverUrl = process.env.CAP_SERVER_URL || 'https://myitutor.com';

const config: CapacitorConfig = {
  appId: 'com.myitutor.app',
  appName: 'iTutor',
  webDir: 'mobile/www',

  server: {
    url: serverUrl,
    // The site is HTTPS-only; refuse to load it over plain HTTP.
    cleartext: false,
    androidScheme: 'https',
    iosScheme: 'https',
    // Shown by the WebView when serverUrl is unreachable.
    errorPath: 'offline.html',
    /**
     * Hosts allowed to render INSIDE the WebView. Anything not listed opens in
     * the system browser instead.
     *
     * Checkout must stay in the WebView, otherwise the redirect back to
     * myitutor.com lands in a different browser and the session is lost.
     * Meet/Zoom are deliberately absent — they belong in their own apps.
     */
    allowNavigation: [
      'myitutor.com',
      '*.myitutor.com',
      'nfkrfciozjxrodkusrhh.supabase.co',
      'checkout.stripe.com',
      'js.stripe.com',
      'hooks.stripe.com',
      '*.wipayfinancial.com',
      'wipayfinancial.com',
    ],
  },

  // Tags the WebView's user agent so the server can tell the app from a browser
  // tab: middleware.ts sends the app's `/` to /app instead of the marketing
  // landing page (lib/native/entry.ts). Takes effect in the next store build.
  appendUserAgent: NATIVE_UA_MARKER,

  ios: {
    // The web app paints its own background; stop the white flash on rotate.
    backgroundColor: '#ffffff',
    // The pages pad for the safe areas themselves. Insetting here as well added
    // the bottom one twice, so every screen scrolled into a blank strip. (The
    // status bar plugin already keeps the top clear.)
    contentInset: 'never',
    limitsNavigationsToAppBoundDomains: false,
  },

  android: {
    backgroundColor: '#ffffff',
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },

  plugins: {
    // iOS: shrink the page to the space above the keyboard. Without this it
    // scrolled the whole page up instead, taking a chat's header and messages
    // off the screen.
    Keyboard: {
      resize: KeyboardResize.Native,
    },
    SplashScreen: {
      // The page hides this as soon as it has drawn the same screen itself
      // (NativeAppBridge). The time here only matters on a slow connection.
      launchShowDuration: 5000,
      launchAutoHide: true,
      backgroundColor: '#123217',
      androidSplashResourceName: 'splash',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: false,
      splashImmersive: false,
    },
    StatusBar: {
      style: 'LIGHT',
      backgroundColor: '#ffffff',
      overlaysWebView: false,
    },
    // Tokens are registered through the existing /api/push-tokens/register
    // route by components/native/NativeAppBridge.tsx.
    FirebaseMessaging: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

export default config;
