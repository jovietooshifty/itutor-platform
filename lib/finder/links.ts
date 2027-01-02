/**
 * Where an anonymous Finder visitor's links point.
 *
 * Every one of them goes through `/find/claim?to=…` rather than straight to the
 * destination. That hop adopts the anonymous run onto whatever account was just
 * created or signed into (see app/find/claim/route.ts), so the answers the
 * family gave before they had an account survive the account. A link that
 * skipped it would strand the run: the cookie still names it, but nothing ever
 * attaches it to a user, and the matches quietly become someone else's problem
 * the next time the cookie expires.
 *
 * Kept as plain string builders in one file because both a server component
 * (MatchResults, the browse page) and a client component (MatchCard) need the
 * same URLs, and two copies of an encoding rule is how one of them ends up
 * subtly different.
 */

export type FinderRole = 'student' | 'parent';

/** Where the questionnaire's matches live. Signed in, it hands on to the role's own matches page. */
export const FINDER_RESULTS_PATH = '/find/results';

/**
 * Where a learner goes once a Google or Apple account is set up (email sign-up
 * decides the same in useSignupFlow): wherever they were headed, else their
 * matches, else the questions, which they have not answered yet.
 */
export function newLearnerHome(p: {
  returnTo: string | null;
  hasFinderRun: boolean;
  finderEnabled: boolean;
  dashboard: string;
}): string {
  if (p.returnTo) return p.returnTo;
  if (!p.finderEnabled) return p.dashboard;
  return p.hasFinderRun ? FINDER_RESULTS_PATH : '/find?trigger=signup';
}

/**
 * Where a visitor with no account goes when they finish the questionnaire: the
 * matches are behind an account (owner, 31 Dec 2026), so sign up first and come
 * straight back to them.
 */
export function signupToSeeMatches(role: FinderRole, query = ''): string {
  return `/signup?role=${role}&redirect=${encodeURIComponent(FINDER_RESULTS_PATH + query)}`;
}

/** The results' filter sheets that an old link can open. */
export type ResultSheet = 'availability' | 'budget' | 'delivery';

export function asResultSheet(raw: string | null | undefined): ResultSheet | null {
  return raw === 'availability' || raw === 'budget' || raw === 'delivery' ? raw : null;
}

/**
 * Where a link to a removed question screen goes now (`/find?step=n`): the
 * results, with that question's filter open. Null when the step still exists.
 * The numbers are the STEP values in lib/finder/wizard.
 */
export function resultsForRemovedStep(step: string | undefined): string | null {
  const sheets: Record<string, ResultSheet | null> = {
    '1': 'availability',
    '2': null, // group or 1:1 is a switch on the results now
    '3': 'delivery',
    '4': 'budget',
    '5': null,
  };
  if (step === undefined || !(step in sheets)) return null;
  const sheet = sheets[step];
  return sheet ? `${FINDER_RESULTS_PATH}?sheet=${sheet}` : FINDER_RESULTS_PATH;
}

/** Is this `?redirect=` value someone on their way back to their matches? */
export function isFinderResultsPath(redirect: string | null | undefined): boolean {
  return (redirect ?? '').split('?')[0] === FINDER_RESULTS_PATH;
}

/** The claim hop, with a validated-at-the-route destination hanging off it. */
function claim(to: string): string {
  return `/find/claim?to=${to}`;
}

/**
 * Create an account, then continue to `to`.
 *
 * The role rides along so signup can skip its own role step — the visitor
 * already answered that question at /start, and asking twice reads as the
 * product not having listened.
 */
export function signupThen(role: FinderRole, to: string): string {
  return `/signup?role=${role}&redirect=${encodeURIComponent(claim(to))}`;
}

/**
 * "Notify me" on a no-match result, for a visitor with no account.
 *
 * Signup with the Finder's role (so it does not ask again), then the claim
 * hop with notify=1, which records the opt-in on the new account before
 * forwarding to the matches. Before this the link carried neither: signup
 * asked the role a second time, and the visitor arrived with the alert still
 * off and had to press "Notify me" again (Liam, 6 Dec 2026).
 */
export function signupThenNotify(role: FinderRole): string {
  return `/signup?role=${role}&redirect=${encodeURIComponent('/find/claim?notify=1&to=/find/results')}`;
}

/** Sign in to an existing account, then continue to `to`. */
export function loginThen(to: string): string {
  return `/login?redirect=${encodeURIComponent(claim(to))}`;
}

/**
 * Where a class card goes.
 *
 * ANONYMOUSLY THIS IS SIGNUP, NOT THE CLASS PAGE. It used to be the class page
 * for everyone, on the reasoning that /api/groups/[groupId] serves anonymous
 * reads and the Join button would ask for the account one screen later — "the
 * account is asked for at the moment it is genuinely needed". The owner decided
 * otherwise: View class asks for the account first, and the class opens on the
 * other side of it. The redirect is what keeps that from being a dead end — the
 * visitor lands on the class they clicked, not on a dashboard.
 */
export function classHref(groupId: string, role: FinderRole, anonymous: boolean): string {
  // A parent's class page is /parent/classes/[id]. /student/explore/[id] is student-only and
  // bounces a parent to signup, which is what "View class" did for signed-in parents.
  const to = role === 'parent' ? `/parent/classes/${groupId}` : `/student/explore/${groupId}`;
  return anonymous ? signupThen(role, to) : to;
}

/**
 * "Browse everything available now" for someone who is signed in: their own Explore.
 * /student/find-tutors is student-only, so a parent sent there was asked to sign up.
 * Anonymous visitors use the Finder's own browse view (/find/browse), built separately.
 */
export function exploreHref(role: FinderRole): string {
  return role === 'parent' ? '/parent/classes' : '/student/find-tutors';
}
