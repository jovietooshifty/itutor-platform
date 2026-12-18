// Browser-safe helpers for sending a pending user to the Welcome back flow.
// No server imports: AuthProvider and the login code both use this.

import { isSameOriginPath } from '@/lib/utils/safeRedirect';
import { isWelcomeRole, WELCOME_BACK_VERSION } from './version';

export const WELCOME_BACK_PATH = '/welcome-back';

/**
 * Pages the gate never redirects away from. The flow itself and the verification
 * pages it hands off to, the feedback pages (pending feedback outranks the flow),
 * and every sign-in, sign-up and recovery page. API routes are not pages.
 */
const EXEMPT_PREFIXES = [
  WELCOME_BACK_PATH,
  '/tutor/verification',
  '/verification',
  '/feedback/',
  '/login',
  '/signup',
  '/forgot-password',
  '/reset-password',
  '/verify-',
  '/auth/',
  '/api/',
  '/terms',
  '/privacy',
];

export function isWelcomeGateExempt(pathname: string): boolean {
  return EXEMPT_PREFIXES.some((p) => pathname.startsWith(p));
}

/**
 * Cheap client-side test, from the profile the caller already holds: is this a
 * tutor, student or parent whose welcome_back_version is behind? When the column
 * is absent (migration 342 not applied) it is undefined and the answer is no.
 */
export function profileBehindWelcome(profile: { role?: unknown; welcome_back_version?: unknown } | null | undefined): boolean {
  if (!profile || !isWelcomeRole(profile.role)) return false;
  return typeof profile.welcome_back_version === 'number' && profile.welcome_back_version < WELCOME_BACK_VERSION;
}

/** Whether to ask /api/welcome-back at all, for this profile on this page. */
export function shouldAskWelcomeRoute(
  profile: { role?: unknown; welcome_back_version?: unknown } | null | undefined,
  pathname: string
): boolean {
  return profileBehindWelcome(profile) && !isWelcomeGateExempt(pathname);
}

/** The flow's address, remembering where the user was going. */
export function welcomeFlowUrl(next?: string | null): string {
  if (!next || !isSameOriginPath(next) || next === '/' || isWelcomeGateExempt(next)) return WELCOME_BACK_PATH;
  return `${WELCOME_BACK_PATH}?next=${encodeURIComponent(next)}`;
}

/**
 * Where to go when the flow ends: the remembered path if it is a same-origin path,
 * otherwise null and the caller picks the role's home.
 */
export function safeNextAfterWelcome(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return isSameOriginPath(raw) && !isWelcomeGateExempt(raw) ? raw : null;
}

/**
 * Ask the server whether the flow is pending. The flag lives on the server, so the
 * browser can only ask. Fails OPEN: a slow or broken answer means "not pending".
 */
export async function fetchWelcomePending(timeoutMs = 4000): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('/api/welcome-back', { cache: 'no-store', signal: controller.signal });
    if (!res.ok) return false;
    const json = (await res.json()) as { pending?: boolean };
    return json.pending === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
