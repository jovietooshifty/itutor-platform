/** Each role's Home page, and the test for "this path is just Home, not a place the user was heading". */

export const HOME: Record<string, string> = {
  tutor: '/tutor/dashboard',
  student: '/student/dashboard',
  parent: '/parent/dashboard',
};

/** The role's Home or the site root, ignoring query, hash and a trailing slash. */
export function isHomePath(next: string, role: string): boolean {
  const path = next.split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  return path === '/' || path === (HOME[role] ?? '');
}
