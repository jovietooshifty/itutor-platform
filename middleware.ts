import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { isVerificationV2Enabled } from '@/lib/featureFlags/verificationV2';
import { NATIVE_HOME, NATIVE_UA_MARKER } from '@/lib/native/entry';
import {
  ATTR_COOKIE,
  LAST_COOKIE,
  ANON_COOKIE,
  ATTR_MAX_AGE,
  ANON_MAX_AGE,
  readAttributionFromUrl,
  serializeAttribution,
} from '@/lib/analytics/attribution';

const PROTECTED_ADMIN_PATHS = ['/admin'];

/** Request header carrying the pathname to server components. */
const PATHNAME_HEADER = 'x-itutor-pathname';
const PROTECTED_REVIEWER_PATHS = ['/reviewer'];

/**
 * Upper bound on the pending-feedback round trip. That check calls Supabase
 * Auth and Postgres, and with no bound a stalled database held EVERY page past
 * Vercel's 25s middleware limit — the whole site answered
 * 504 MIDDLEWARE_INVOCATION_TIMEOUT on 2026-10-08 UTC. A healthy check takes
 * ~300ms; past this the page renders without it.
 */
const FEEDBACK_CHECK_TIMEOUT_MS = 2000;

/**
 * Root-level files served from /public: the push service worker, icons, OG
 * images. The browser fetches /firebase-messaging-sw.js with the user's cookies
 * on every load, so it used to run the pending-feedback gate as well.
 *
 * Single path segment only, so /admin/* and /tutors/[id] can never match.
 */
const ROOT_STATIC_FILE = /^\/[^/]+\.(?:js|css|png|svg|ico|jpe?g|webp|gif|txt|xml|json|html|webmanifest)$/i;

function isPublicAssetPath(pathname: string) {
  return (
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/assets/') ||
    // Logos and auth artwork (public/brand). Signed-in requests for these used
    // to run the pending-feedback gate, which can redirect an <img> to a page.
    pathname.startsWith('/brand/') ||
    pathname.startsWith('/favicon') ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml' ||
    pathname === '/manifest.json' ||
    ROOT_STATIC_FILE.test(pathname)
  );
}

/**
 * True when the request carries a Supabase session cookie — sb-<ref>-auth-token,
 * or its .0/.1 chunks (the -code-verifier cookie is not a session). The
 * pending-feedback check can only ever redirect a signed-in user, so without
 * one it is a guaranteed-useless round trip.
 */
function hasSessionCookie(request: NextRequest) {
  return request.cookies.getAll().some(c => /^sb-.+-auth-token(?:\.\d+)?$/.test(c.name));
}

function isFeedbackExemptPath(pathname: string) {
  return (
    pathname.startsWith('/feedback/') ||
    pathname.startsWith('/api/feedback/')
  );
}

/**
 * Routes whose primary audience has no account.
 *
 * These skip the pending-feedback gate — which fires a server-side fetch on
 * every non-API page request and can only ever redirect an AUTHENTICATED user
 * who owes a rating, so on these routes it is a guaranteed-useless round trip in
 * front of the product's new front door.
 *
 * NOT added to isFeedbackExemptPath, even though the name fits: that predicate
 * feeds the early return at the top of middleware(), which returns WITHOUT
 * applying cookies. Exempting /find there would mean itutor_anon is never minted
 * on the wizard — and that cookie is both the attribution key and the abuse
 * guard on /api/finder/submit, which refuses a request without it. So the skip
 * happens further down, next to the /r/[code] one, where cookies are applied
 * first.
 *
 * Prefix-matched on `/find/` so it covers /find/results and /find/browse.
 */
function isAnonymousFirstPath(pathname: string) {
  return pathname === '/start' || pathname === '/find' || pathname.startsWith('/find/');
}

function isApiPath(pathname: string) {
  return pathname.startsWith('/api/');
}

function isProtectedPath(pathname: string) {
  return (
    PROTECTED_ADMIN_PATHS.some(p => pathname.startsWith(p)) ||
    PROTECTED_REVIEWER_PATHS.some(p => pathname.startsWith(p))
  );
}

/**
 * /r/[code] is a pure attribution redirect. The pending-feedback gate is
 * skipped here so the campaign hop stays a single fast redirect; the gate
 * still fires on the destination page, so nothing is bypassed.
 */
function isAttributionRedirectPath(pathname: string) {
  return pathname === '/r' || pathname.startsWith('/r/');
}

// ---------------------------------------------------------------------------
// Attribution (Find Your iTutor Build Plan §2.2)
//
// Cookies must be set before render so a server component on /find can read
// them. This is deliberately not done client-side: a client-side write loses
// the first hit on slow connections, which is exactly the traffic paid
// campaigns buy.
// ---------------------------------------------------------------------------

interface PendingCookie {
  name: string;
  value: string;
  maxAge: number;
}

function collectAttributionCookies(request: NextRequest): PendingCookie[] {
  const pending: PendingCookie[] = [];

  // /r/[code] writes all three cookies itself, and its first-touch cookie
  // carries the link's code. Writing them here too would race it with a second
  // Set-Cookie of each: Instagram appends ?utm_source=ig to every bio-link tap,
  // so this function would mint a first touch WITHOUT the code, and if the
  // browser kept that one the signup would never be credited to the link. A
  // second itutor_anon would likewise split one visitor into two.
  const { pathname } = request.nextUrl;
  if (pathname === '/r' || pathname.startsWith('/r/')) return pending;

  const attribution = readAttributionFromUrl(request.nextUrl);

  if (attribution) {
    const serialized = serializeAttribution(attribution);

    // First touch only — never overwrite an existing itutor_attr.
    if (!request.cookies.get(ATTR_COOKIE)) {
      pending.push({ name: ATTR_COOKIE, value: serialized, maxAge: ATTR_MAX_AGE });
    }

    // Last touch is rewritten on every attributed visit.
    pending.push({ name: LAST_COOKIE, value: serialized, maxAge: ATTR_MAX_AGE });
  }

  // Always ensure an anon id exists, attributed visit or not — it is what ties
  // pre-signup landing events to the account that eventually registers.
  if (!request.cookies.get(ANON_COOKIE)) {
    pending.push({ name: ANON_COOKIE, value: crypto.randomUUID(), maxAge: ANON_MAX_AGE });
  }

  return pending;
}

/**
 * Applied to every response this middleware can return, including redirects.
 * A cookie set only on the NextResponse.next() path would be dropped on
 * exactly the redirect flows campaign traffic goes through.
 */
function applyCookies(response: NextResponse, pending: PendingCookie[]) {
  for (const cookie of pending) {
    response.cookies.set({
      name: cookie.name,
      value: cookie.value,
      maxAge: cookie.maxAge,
      path: '/',
      sameSite: 'lax',
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
    });
  }
  return response;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isPublicAssetPath(pathname) || isFeedbackExemptPath(pathname) || isApiPath(pathname)) {
    return NextResponse.next();
  }

  // The native app never shows the marketing landing page: its front door is /app
  // (see lib/native/entry.ts). The WebView user agent carries the marker.
  if (pathname === '/' && request.headers.get('user-agent')?.includes(NATIVE_UA_MARKER)) {
    return NextResponse.redirect(new URL(NATIVE_HOME, request.url));
  }

  // The teacher verification page: a signed-out visitor is redirected to the login page here,
  // with a real 307. (A redirect from inside the page streams as a 200 with a client-side hop.)
  // Role checks stay in the page and its API routes.
  if (pathname.startsWith('/tutor/verification-v2') && !hasSessionCookie(request)) {
    const login = new URL('/login', request.url);
    login.searchParams.set('next', pathname);
    return NextResponse.redirect(login);
  }

  // One verification flow at a time, chosen by VERIFICATION_V2_ENABLED. Every
  // "Apply for verification" / "Get verified" link in the app points at
  // /tutor/verification; with v2 on it lands on the v2 flow, with v2 off the
  // old flow keeps working and the v2 URL goes back to it instead of a 404.
  if (pathname === '/tutor/verification' || pathname === '/tutor/verification/upload') {
    if (isVerificationV2Enabled()) {
      return NextResponse.redirect(new URL('/tutor/verification-v2', request.url));
    }
  } else if (pathname === '/tutor/verification-v2' && !isVerificationV2Enabled()) {
    return NextResponse.redirect(new URL('/tutor/verification', request.url));
  }

  const attributionCookies = collectAttributionCookies(request);

  // /start is the first of the three questions, "who are you looking for?". An
  // account already answers that, so a signed-in visitor goes straight on. /find
  // copes with a stale cookie: with no role it asks the same question itself.
  if (pathname === '/start' && hasSessionCookie(request)) {
    const find = new URL('/find', request.url);
    find.search = request.nextUrl.search;
    return applyCookies(NextResponse.redirect(find), attributionCookies);
  }

  // Pass the pathname to server components. app/admin/layout.tsx uses it to
  // keep the marketing role on its allowed pages (layouts get no pathname of
  // their own). Always overwritten here, so a client cannot supply it.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(PATHNAME_HEADER, pathname);
  const next = () => NextResponse.next({ request: { headers: requestHeaders } });

  // Block unauthenticated access to admin/reviewer routes at the server level
  if (isProtectedPath(pathname)) {
    const response = applyCookies(next(), attributionCookies);

    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          get(name) {
            return request.cookies.get(name)?.value;
          },
          set(name, value, options) {
            response.cookies.set({ name, value, ...options });
          },
          remove(name, options) {
            response.cookies.set({ name, value: '', ...options });
          },
        },
      }
    );

    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      const loginUrl = new URL('/login', request.url);
      loginUrl.searchParams.set('next', pathname);
      return applyCookies(NextResponse.redirect(loginUrl), attributionCookies);
    }
  }

  if (
    isAttributionRedirectPath(pathname) ||
    isAnonymousFirstPath(pathname) ||
    !hasSessionCookie(request)
  ) {
    return applyCookies(next(), attributionCookies);
  }

  // Feedback redirect check for authenticated pages. Time-boxed and fail-open:
  // the abort also covers reading the body below.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEEDBACK_CHECK_TIMEOUT_MS);
  try {
    const pendingUrl = new URL('/api/feedback/pending', request.url);
    const res = await fetch(pendingUrl, {
      headers: {
        cookie: request.headers.get('cookie') || '',
      },
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!res.ok) {
      return applyCookies(next(), attributionCookies);
    }

    const data = (await res.json().catch(() => ({}))) as { redirectTo?: string | null };
    const redirectTo = data?.redirectTo;

    if (redirectTo && pathname !== redirectTo) {
      return applyCookies(
        NextResponse.redirect(new URL(redirectTo, request.url)),
        attributionCookies
      );
    }
  } catch {
    // If the check fails or times out, do not block navigation.
  } finally {
    clearTimeout(timer);
  }

  return applyCookies(next(), attributionCookies);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image).*)'],
};
