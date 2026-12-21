// POST /api/finder/notify-me — the no-match opt-in.
//
// Flips `demand_signals.notify_optin` for the family's latest request. That flag
// is the difference between soft demand and committed demand, and the demand map
// ranks on it: raw counts include people who shrugged, opt-ins do not.
//
// Accepts a form POST (the results page posts without JavaScript, so the CTA
// works even if the client bundle fails) and redirects back with a marker.
//
// ── AUTHORISATION CHANGED, AND IT GOT STRONGER ──────────────────────────────
// This route used to authorise SOLELY by `user_id = <session>`, which is exactly
// the authority a pre-auth run does not have. It now accepts either proof:
//
//   a session  → the caller's own latest request
//   the httpOnly finder_token cookie → the run that token names
//
// THE POSTED `request_id` IS NO LONGER AN AUTHORISATION INPUT. It arrives from a
// form field, so it was never a capability; previously the `user_id` filter was
// what saved us, which meant a signed-in user could post any request_id and be
// silently scoped back to their own. Now the cookie or the session picks the row
// and the form field is ignored entirely. Strictly fewer ways to be wrong.
//
// ANONYMOUS OPT-INS ARE NOT ACCEPTED — deliberately, and this is a product
// decision rather than an oversight. /api/cron/resolve-demand emails from
// `profiles.email`, so a signal with no user behind it is a promise the system
// cannot keep: recorded, ranked, and never honoured. The anonymous results screen
// therefore offers "create a free account and we'll email you" instead, and the
// claim flips this flag once there is an address to send to. A visitor who
// reaches this route with a token but no session is redirected to that path
// rather than being quietly told "we'll let you know".

import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient, getServerClient } from '@/lib/supabase/server';
import { isFinderEnabled } from '@/lib/featureFlags/finder';
import { readFinderToken } from '@/lib/finder/token';
import { signupThenNotify } from '@/lib/finder/links';
import { optInLatestFinderRun } from '@/lib/finder/notifyOptIn';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!isFinderEnabled()) {
    return NextResponse.json({ error: 'not_enabled' }, { status: 404 });
  }

  let userId: string | null = null;
  try {
    const supabase = await getServerClient();
    const { data } = await supabase.auth.getUser();
    userId = data.user?.id ?? null;
  } catch {
    userId = null;
  }

  const service = getServiceClient();

  // No session: this can only be an anonymous visitor, whose opt-in we cannot
  // deliver on. Send them to make an account. The link carries the run's role
  // (signup does not ask again) and notify=1 on the claim hop, which records
  // the opt-in once the account exists (lib/finder/links signupThenNotify).
  // A 401 JSON body would replace their results screen with raw JSON, which is
  // the one thing a no-JS form post must never do.
  if (!userId) {
    const token = await readFinderToken();
    let target = '/find/results?notify=failed';
    if (token) {
      const { data: run } = await service.from('finder_requests').select('role').eq('token', token).maybeSingle();
      const role = (run as { role?: string | null } | null)?.role === 'parent' ? 'parent' : 'student';
      target = signupThenNotify(role);
    }
    return NextResponse.redirect(new URL(target, req.url), 303);
  }

  if (!(await optInLatestFinderRun(service, userId))) {
    return NextResponse.redirect(new URL('/find/results?notify=failed', req.url), 303);
  }

  // 303 so the browser follows with GET rather than re-POSTing the form.
  return NextResponse.redirect(new URL('/find/results?notify=ok', req.url), 303);
}
