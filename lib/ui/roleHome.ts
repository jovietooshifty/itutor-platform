/**
 * Where "home" is for a signed-in account: the iTutor logo in the app header
 * and the "Back to iTutor" link on the public Help / Terms / Privacy pages both
 * go here (owner, 13 Dec 2026: the logo has to take you to your dashboard).
 */

const HOME_BY_ROLE: Record<string, string> = {
  student: '/student/dashboard',
  tutor: '/tutor/dashboard',
  parent: '/parent/dashboard',
  reviewer: '/reviewer/dashboard',
  admin: '/admin',
};

/** The dashboard for a profile role; '/' for no role or an unknown one. */
export function roleHomeHref(role: string | null | undefined): string {
  return (role && HOME_BY_ROLE[role]) || '/';
}

/**
 * The dashboard for the role area a path sits in: '/student/...' goes to the
 * student dashboard, and so on. Null outside the three app areas, so callers
 * can fall back to the profile's role.
 */
export function roleHomeFromPath(pathname: string | null | undefined): string | null {
  const area = (pathname ?? '').split('/')[1];
  if (area === 'student' || area === 'tutor' || area === 'parent') return HOME_BY_ROLE[area];
  return null;
}
