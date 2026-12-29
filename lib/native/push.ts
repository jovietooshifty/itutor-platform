import { getNativePlatform, isNativeApp } from '@/lib/native/platform';

/** localStorage copy of the last token this device registered. */
export const NATIVE_TOKEN_STORAGE_KEY = 'itutor_push_token_native_v1';

export type PushPermission = 'granted' | 'denied' | 'prompt' | 'unavailable';

/**
 * What the OS currently says about notifications, WITHOUT asking.
 *
 * The app used to request permission the moment it booted, before anyone had
 * seen why. The Figma set puts an explanation first (OB11, "Never miss a
 * class"), so boot now only checks, and the system dialog is raised by
 * askForPushPermission() from that screen.
 */
export async function getPushPermission(): Promise<PushPermission> {
  if (!isNativeApp()) return 'unavailable';
  try {
    const { FirebaseMessaging } = await import('@capacitor-firebase/messaging');
    const { receive } = await FirebaseMessaging.checkPermissions();
    if (receive === 'granted') return 'granted';
    if (receive === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'unavailable';
  }
}

/**
 * Raises the system permission dialog and, when allowed, registers this
 * device's token. Returns whether notifications are now on.
 */
export async function askForPushPermission(): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    const { FirebaseMessaging } = await import('@capacitor-firebase/messaging');
    const { receive } = await FirebaseMessaging.requestPermissions();
    if (receive !== 'granted') return false;
    return await registerNativePushToken();
  } catch {
    return false;
  }
}

/**
 * Posts this device's FCM token to the same /api/push-tokens/register route the
 * web uses, tagged with the real platform so the sender picks the right
 * payload. Re-posts an unchanged token too: the route touches last_used_at,
 * which is how stale devices get pruned. Assumes permission is granted.
 */
export async function registerNativePushToken(): Promise<boolean> {
  const platform = getNativePlatform();
  if (!platform) return false;

  const { FirebaseMessaging } = await import('@capacitor-firebase/messaging');
  const { token } = await FirebaseMessaging.getToken();
  if (!token) return false;

  const res = await fetch('/api/push-tokens/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, platform }),
  });

  if (res.ok) {
    try {
      window.localStorage.setItem(NATIVE_TOKEN_STORAGE_KEY, token);
    } catch {
      /* private mode */
    }
  }
  return res.ok;
}
