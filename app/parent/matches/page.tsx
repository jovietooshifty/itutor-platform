/**
 * /parent/matches — "My best matches".
 *
 * The permanent home of the Finder's answer, inside the parent shell
 * (supplied by ParentShell, imported here). The wizard is a one-time interstitial;
 * this is where its answers live afterwards and where filters get edited.
 */

import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getServerClient } from '@/lib/supabase/server';
import { getLatestFinderRequest } from '@/lib/finder/latestRequest';
import { adoptFinderRunFromCookie } from '@/lib/finder/adoptFromCookie';
import ParentShell from '@/components/parent/ParentShell';
import MatchResults from '@/components/finder/MatchResults';
import FinderResultsScreen from '@/components/finder/FinderResultsScreen';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';
import { FinderButton } from '@/components/finder/v2/FinderKit';
import ParentV2Shell from '@/components/parent/v2/ParentV2Shell';
import { isFinderEnabled } from '@/lib/featureFlags/finder';

export const dynamic = 'force-dynamic';

export default async function ParentMatchesPage({
  searchParams,
}: {
  searchParams: { notify?: string; level?: string; sheet?: string };
}) {
  if (!isFinderEnabled()) redirect('/parent/dashboard');

  const supabase = await getServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login?redirect=/parent/matches');

  // Belt and braces. /find/claim and the auth callback both claim already, but
  // this is where someone lands who reached an account by a path neither covers
  // — logging in from the nav, an email link, a second device. Idempotent, one
  // indexed read, and Class Match Week does the same on three pages for the same
  // reason: guessing the single correct moment to claim is how you end up wrong
  // on whichever path nobody tested.
  await adoptFinderRunFromCookie(user.id);

  const row = await getLatestFinderRequest(supabase, user.id);

  // Never run the Finder? Invite rather than redirect. A redirect into a forced
  // wizard from a page the student chose to open takes the choice away, and this
  // page is reachable from the dashboard card.
  if (!row && isNewUiEnabled()) {
    return (
      <ParentV2Shell width="wide">
        <div className="flex max-w-[480px] flex-col gap-ds-3">
          <h1 className="font-display text-[30px] font-extrabold leading-[1.08] text-ink">My best matches</h1>
          <p className="text-[15px] leading-[1.45] text-ink-muted">
            Answer three quick questions and see the classes that fit your level and subjects.
          </p>
          <FinderButton tone="parent" href="/find?trigger=dashboard">
            Find my iTutor
          </FinderButton>
        </div>
      </ParentV2Shell>
    );
  }

  if (!row) {
    return (
      <ParentShell>
      <div className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
        <h1 className="text-[24px] font-semibold tracking-tight text-ink sm:text-[28px]">
          My best matches
        </h1>
        <p className="mt-2 text-[15px] leading-relaxed text-ink-muted">
          Answer three quick questions and see the classes that fit your level
          and subjects.
        </p>
        <Link
          href="/find?trigger=dashboard"
          className="mt-6 inline-flex rounded-full bg-brand px-6 py-3 text-[15px] font-semibold text-[#0d2318] transition hover:brightness-110"
        >
          Find my iTutor
        </Link>
      </div>
      </ParentShell>
    );
  }

  if (isNewUiEnabled()) {
    return (
      <ParentV2Shell width="wide">
        <FinderResultsScreen row={row} role="parent" searchParams={searchParams} />
      </ParentV2Shell>
    );
  }

  return (
    <ParentShell>
      <MatchResults row={row} notify={searchParams?.notify} />
    </ParentShell>
  );
}
