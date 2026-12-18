/**
 * The current version of the Welcome back flow.
 *
 * A profile is done when profiles.welcome_back_version is at least this. Bump it
 * to send everybody through a new flow; leave it alone otherwise. Migration 342
 * sets the column default to 1, so accounts created after launch start done.
 *
 * Plain constant, no imports: the browser gate and the server route both read it.
 */
export const WELCOME_BACK_VERSION = 1;

/** Roles the flow is written for. Admins, reviewers and marketing staff never see it. */
export const WELCOME_ROLES = ['tutor', 'student', 'parent'] as const;
export type WelcomeRole = (typeof WELCOME_ROLES)[number];

export function isWelcomeRole(role: unknown): role is WelcomeRole {
  return typeof role === 'string' && (WELCOME_ROLES as readonly string[]).includes(role);
}
