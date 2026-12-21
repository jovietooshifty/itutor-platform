// GET /find/claim?to=/somewhere — adopt the anonymous run, then continue.
//
// The single hop every post-signup and post-login redirect in this flow points
// at. A visitor answers the questionnaire with no account, clicks through to a
// class, signs in or signs up, and arrives here: the run is adopted onto the
// new account and they are forwarded to where they were actually going.
//
// WHY A ROUTE AND NOT A HOOK ON EACH DESTINATION. The destinations are a class
// page (a client component), the marketplace, and the matches screen — three
// unrelated files that would each need to grow a Finder concern, and any one of
// them missing it means a family silently loses their answers. One route, one
// place to be right.
//
// It is deliberately thin. The adoption itself is idempotent and never throws
// (lib/finder/claim.ts), and the belt-and-braces claims on /student/matches and
// /parent/matches catch anyone who reaches an account by a path that skipped
// this. Being called twice costs one indexed read.
//
// `?to=` is validated through safeRedirectPath — it arrives from a query string,
// so an unvalidated forward here would be an open redirect wearing a helpful
// hat.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { adoptFinderRunFromCookie } from '@/lib/finder/adoptFromCookie';
import { optInLatestFinderRun } from '@/lib/finder/notifyOptIn';
import { isFinderEnabled } from '@/lib/featureFlags/finder';
import { safeRedirectPath } from '@/lib/utils/safeRedirect';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const to = safeRedirectPath(request.nextUrl.searchParams.get('to'));
  // "Notify me" pressed before there was an account (lib/finder/links
  // signupThenNotify). Carried through a login bounce too.
  const notify = request.nextUrl.searchParams.get('notify') === '1';

  const supabase = await getServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    // Reached without a session: the sign-in did not complete, or someone opened
    // the URL directly. Send them to log in and come straight back, so the
    // adoption still happens rather than being silently skipped.
    const qs = new URLSearchParams();
    if (notify) qs.set('notify', '1');
    if (to) qs.set('to', to);
    const back = `/find/claim${qs.toString() ? `?${qs}` : ''}`;
    return NextResponse.redirect(
      new URL(`/login?redirect=${encodeURIComponent(back)}`, request.url)
    );
  }

  await adoptFinderRunFromCookie(user.id);

  // Default destination is the account's permanent matches home rather than a
  // dashboard: the visitor's last screen was their matches, and returning them
  // anywhere else reads as having lost them.
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  const role = (profile as { role?: string | null } | null)?.role ?? null;
  const fallback = role === 'parent' ? '/parent/matches' : '/student/matches';
  const dest = new URL(to ?? fallback, request.url);

  // The opt-in the visitor asked for before signing up, recorded now that the
  // run is theirs, so they never press "Notify me" twice. The matches page
  // reads ?notify= to show "You're on the list" (or the retry on failure).
  if (notify && isFinderEnabled()) {
    const okd = await optInLatestFinderRun(getServiceClient(), user.id);
    dest.searchParams.set('notify', okd ? 'ok' : 'failed');
  }

  return NextResponse.redirect(dest);
}
