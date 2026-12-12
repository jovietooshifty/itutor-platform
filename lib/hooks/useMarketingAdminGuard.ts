'use client';

// Client-side gate for the marketing pages under /admin/marketing. It saves a
// render for someone who should not be here. The real checks are on the server:
// app/admin/layout.tsx for the page, and requireAdmin('marketing') on every API.

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';

export function useMarketingAdminGuard() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [role, setRole] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push('/login'); return; }
      const { data: profile } = await supabase
        .from('profiles')
        .select('role, is_reviewer')
        .eq('id', user.id)
        .single();
      if (cancelled) return;
      const ok =
        profile?.role === 'admin' || profile?.role === 'marketing' || profile?.is_reviewer === true;
      if (!ok) { router.push('/login'); return; }
      setRole(profile?.role ?? null);
      setReady(true);
    })();
    return () => { cancelled = true; };
  }, [router]);

  return { ready, role };
}
