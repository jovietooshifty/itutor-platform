'use client';

/** /admin/link-tracking/new — create an attribution link. */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';
import DashboardLayout from '@/components/DashboardLayout';
import NewLinkForm from '@/components/admin/link-tracking/NewLinkForm';

export default function NewAttributionLinkPage() {
  const router = useRouter();
  const [authLoading, setAuthLoading] = useState(true);
  const [origin, setOrigin] = useState('');

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        router.push('/login');
        return;
      }
      const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single();
      if (profile?.role !== 'admin' && profile?.role !== 'marketing') {
        router.push('/login');
        return;
      }
      setAuthLoading(false);
    })();
  }, [router]);

  return (
    <DashboardLayout role="admin" userName="Admin">
      {authLoading ? (
        <div className="flex items-center justify-center py-20 text-gray-500">Loading…</div>
      ) : (
        <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
          <Link href="/admin/link-tracking" className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-semibold text-gray-800 hover:bg-gray-50">
            ← Attribution Links
          </Link>
          <h1 className="mt-5 text-3xl font-bold text-gray-900">New link</h1>
          <p className="mt-1 max-w-xl text-sm text-gray-600">
            Anyone who opens this link is counted, along with the signups and paid class joins that follow.
          </p>
          <div className="mt-6">
            <NewLinkForm origin={origin} />
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
