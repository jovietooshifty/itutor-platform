/**
 * /find/results — the way to the questionnaire's matches. It needs an account.
 *
 * Signed in: adopt the run this browser answered and hand on to the role's own
 * matches page. Signed out with a run: sign up first, then come back here (owner,
 * 31 Dec 2026). The redirect is made on the server, so typing the address does
 * not show the matches either. Signed out with no run: an invitation to start.
 *
 * It is also still the notify-me redirect target, so `?notify=` has to keep
 * working for the signed-in branch.
 */

import { redirect } from 'next/navigation';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { readFinderToken } from '@/lib/finder/token';
import { adoptFinderRunFromCookie } from '@/lib/finder/adoptFromCookie';
import { signupToSeeMatches } from '@/lib/finder/links';
import Link from 'next/link';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';
import { FinderButton } from '@/components/finder/v2/FinderKit';
import PublicFinderFrameV2 from '@/components/finder/v2/PublicFinderFrameV2';

export const dynamic = 'force-dynamic';

export default async function FinderResultsPage({
  searchParams,
}: {
  searchParams: { notify?: string; sheet?: string; level?: string };
}) {
  const supabase = await getServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const carried = new URLSearchParams();
  for (const key of ['notify', 'sheet', 'level'] as const) {
    const value = searchParams?.[key];
    if (value) carried.set(key, value);
  }
  const query = carried.size > 0 ? `?${carried.toString()}` : '';

  // ── Signed in: adopt, then hand over to the permanent home ────────────────
  // The adoption happens HERE as well as on the matches pages because this is
  // the page an anonymous visitor is standing on when they sign in — claiming
  // before the redirect means the run is already theirs by the time they arrive.
  if (user) {
    await adoptFinderRunFromCookie(user.id);

    const { data } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    const role = (data as { role?: string | null } | null)?.role ?? null;
    const base = role === 'parent' ? '/parent/matches' : '/student/matches';
    redirect(`${base}${query}`);
  }

  // ── No account yet: sign up, then see them ────────────────────────────────
  const token = await readFinderToken();
  if (!token) return <NoRun />;

  // Service client: an anonymous caller has no RLS identity, and the
  // authenticated policy is scoped to user_id — the column that is null here.
  // The token is the capability, and it is httpOnly so a page cannot forge one.
  const { data, error } = await getServiceClient()
    .from('finder_requests')
    .select('role')
    .eq('token', token)
    .maybeSingle();
  if (error) console.error('[find/results] run read failed:', error.message);
  if (!data) return <NoRun />;

  redirect(signupToSeeMatches((data as { role?: string }).role === 'parent' ? 'parent' : 'student', query));
}

/**
 * No token, or a token with nothing behind it — an expired cookie, a cleared
 * browser, or someone who opened the URL directly. An invitation rather than an
 * error: there is nothing wrong, they simply have not answered anything yet.
 */
function NoRun() {
  if (isNewUiEnabled()) {
    return (
      <PublicFinderFrameV2 role="student" returnTo="/find/results">
        <div className="mx-auto flex w-full max-w-[440px] flex-col gap-ds-3 pt-ds-8">
          <h1 className="font-display text-[30px] font-extrabold leading-[1.08] text-ink">Let&rsquo;s find your iTutor</h1>
          <p className="text-[15px] leading-[1.45] text-ink-muted">
            Answer a few quick questions, then make an account to see the classes that fit.
          </p>
          <FinderButton tone="student" href="/start">
            Start
          </FinderButton>
        </div>
      </PublicFinderFrameV2>
    );
  }
  return (
    <div className="mx-auto w-full max-w-lg px-4 py-16 text-center sm:px-6">
      <h1 className="text-[24px] font-semibold tracking-tight text-ink">
        Let&rsquo;s find your iTutor
      </h1>
      <p className="mt-2 text-[15px] leading-relaxed text-ink-muted">
        Answer a few quick questions, then make an account to see the classes
        that fit.
      </p>
      <Link
        href="/start"
        className="mt-6 inline-flex rounded-full bg-brand px-6 py-3 text-[15px] font-semibold text-white transition hover:brightness-110"
      >
        Start
      </Link>
    </div>
  );
}
