// Who may reach which part of /admin.
//
// Three kinds of admin account:
//   - full admins: profiles.role = 'admin' (and reviewers, is_reviewer = true,
//     who pass requireAdmin('full') as they always have);
//   - the marketing admin: profiles.role = 'marketing'. Reaches only the
//     marketing areas below. Because the role is not 'admin', every existing
//     requireAdmin('full') check, every RLS policy keyed on role = 'admin' and
//     every client-side `role !== 'admin'` check already refuses it: it is
//     default-deny. New marketing surfaces opt in with requireAdmin('marketing').
//
// The marketing account used to be one email address in
// NEXT_PUBLIC_MARKETING_ADMIN_EMAIL, which shipped in the browser bundle and
// was enforced mostly by client redirects. That is gone: the role lives in the
// database and is checked on the server.

// Superadmins can perform destructive admin actions (delete accounts,
// hard-delete classes, change roles). Designated by a comma-separated env list.
// Server-side only — not exposed to the client bundle (no NEXT_PUBLIC prefix),
// so isSuperAdmin() is only meaningful in server code. Enforce it on every
// destructive endpoint, never in the UI alone.
const SUPERADMIN_EMAILS = (process.env.SUPERADMIN_EMAILS ?? '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

/**
 * 'full'             — admins and reviewers only.
 * 'marketing'        — admins, reviewers and the marketing role.
 * 'email-management' — admins and reviewers only. The marketing role lost
 *                      email management in the Dec 7 review (it also listed
 *                      every account's email); kept as its own name so the
 *                      email routes can be reopened in one place.
 */
export type AdminAccessScope = 'full' | 'marketing' | 'email-management';

export const MARKETING_ROLE = 'marketing';

/** Where the marketing role lands, and the page it is sent back to. */
export const MARKETING_HOME_PATH = '/admin/marketing';

/**
 * The /admin pages the marketing role may open. Prefix match: each entry also
 * covers its sub-pages (e.g. /admin/credit-codes/<id>/print).
 */
export const MARKETING_ADMIN_PATHS = [
  '/admin/marketing',
  '/admin/link-tracking',
  '/admin/credit-codes',
  '/admin/demand',
] as const;

function normalizeEmail(email?: string | null) {
  return (email || '').trim().toLowerCase();
}

export function isSuperAdmin(email?: string | null) {
  const normalized = normalizeEmail(email);
  if (!normalized || SUPERADMIN_EMAILS.length === 0) return false;
  return SUPERADMIN_EMAILS.includes(normalized);
}

export function isMarketingRole(role?: string | null) {
  return role === MARKETING_ROLE;
}

export function isMarketingAdminPath(pathname: string) {
  return MARKETING_ADMIN_PATHS.some(
    (p) => pathname === p || pathname.startsWith(p + '/')
  );
}

/** Home page for an admin-panel account, by role. */
export function getAdminHomePath(role?: string | null) {
  return isMarketingRole(role) ? MARKETING_HOME_PATH : '/admin/dashboard';
}

/** True when a profile may use an admin surface of the given scope. */
export function canAccessAdminScope(
  profile: { role?: string | null; is_reviewer?: boolean | null } | null | undefined,
  scope: AdminAccessScope = 'full'
) {
  if (!profile) return false;
  if (profile.role === 'admin' || profile.is_reviewer === true) return true;
  if (isMarketingRole(profile.role)) return scope === 'marketing';
  return false;
}
