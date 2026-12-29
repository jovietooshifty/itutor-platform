/**
 * /app — the native app's front door (Figma OB01-OB04).
 *
 * The Capacitor shell loads the live site, so without this the app would open
 * on the marketing landing page. middleware.ts sends the app's `/` here (see
 * lib/native/entry.ts). Reached from a browser it still works, it is simply
 * the intro; nothing here is secret.
 *
 *   signed in  -> the account's home, decided here on the server so no screen
 *                 flashes first
 *   signed out -> splash, then the three intro slides on the first launch, or
 *                 log in on a later one (components/native/AppIntro)
 */

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createServerClient } from '@supabase/ssr';
import AppIntro from '@/components/native/AppIntro';
import { getAdminHomePath, isMarketingRole } from '@/lib/auth/adminAccess';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'iTutor' };

export default async function AppEntryPage() {
  const cookieStore = cookies();
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      get(name: string) {
        return cookieStore.get(name)?.value;
      },
    },
  });

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (session) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, is_reviewer')
      .eq('id', session.user.id)
      .maybeSingle();

    if (profile) {
      if (isMarketingRole(profile.role) || profile.role === 'admin') redirect(getAdminHomePath(profile.role));
      if (profile.is_reviewer) redirect('/reviewer/dashboard');
      if (profile.role === 'student') redirect('/student/dashboard');
      if (profile.role === 'parent') redirect('/parent/dashboard');
      if (profile.role === 'tutor') redirect('/tutor/dashboard');
    }
    // A session with no usable profile is an account still being set up: the
    // login page knows how to finish that, so let it.
    redirect('/login');
  }

  return <AppIntro />;
}
