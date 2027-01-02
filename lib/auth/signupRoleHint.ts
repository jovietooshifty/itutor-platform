/**
 * The account type someone had chosen when they tapped "Sign up with Google" or
 * "Sign up with Apple". The trip to the provider drops it, so
 * /signup/complete-role reads it back to tick that card rather than asking from
 * scratch. It only pre-selects: the person still confirms, because an account
 * type cannot be changed later.
 */

export type SignupRoleHint = 'student' | 'parent' | 'tutor';

const KEY = 'itutor:signup-role';

export function rememberSignupRole(role: SignupRoleHint): void {
  try {
    window.localStorage.setItem(KEY, role);
  } catch {
    // Private browsing: they are simply asked again.
  }
}

/** Reads the hint once and forgets it. */
export function takeSignupRole(): SignupRoleHint | null {
  try {
    const value = window.localStorage.getItem(KEY);
    window.localStorage.removeItem(KEY);
    return value === 'student' || value === 'parent' || value === 'tutor' ? value : null;
  } catch {
    return null;
  }
}
