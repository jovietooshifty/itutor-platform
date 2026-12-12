import { type ReactNode } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireAdmin } from '@/lib/middleware/adminAuth';
import {
  MARKETING_HOME_PATH,
  isMarketingAdminPath,
  isMarketingRole,
} from '@/lib/auth/adminAccess';

// Defense-in-depth: gate every /admin/* page render on the server, not just
// in middleware. Middleware is the first line, but this closes the
// page-render gap if middleware is ever bypassed (cf. CVE-2025-29927).
//
// Scope 'marketing' is the most permissive admin scope: it admits full admins,
// reviewers and the marketing role. The marketing role is then held to its own
// pages here, on the server, so a typed URL never renders another admin page
// for it. Its data is refused separately by every API (requireAdmin('full')).
export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const { error, user, profile } = await requireAdmin('marketing');

  if (error) {
    redirect(user ? '/' : '/login');
  }

  if (isMarketingRole(profile?.role)) {
    // Set by middleware.ts. Missing only if middleware did not run; fail
    // closed by sending the account to its home page.
    const pathname = headers().get('x-itutor-pathname') ?? '';
    if (!isMarketingAdminPath(pathname)) {
      redirect(MARKETING_HOME_PATH);
    }
  }

  return <>{children}</>;
}
