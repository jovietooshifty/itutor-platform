'use client';

/**
 * /admin/link-tracking — Attribution links: which links bring people in, and
 * which of them pay for a class.
 *
 * Every link is /r/<code>: the redirect records the click and stamps the code
 * onto the visitor, and the account they create later carries it in
 * first_touch (migration 267). Links have a type and an owner (migration 310);
 * paid and free class joins per link come from migration 313.
 *
 * The older per-platform view (Instagram / TikTok / Facebook cards and tables)
 * was removed in the Dec 7 review: it showed the same links twice. Social
 * links are created and listed in the panel like every other link.
 *
 * The data comes from /api/admin/campaign-links; this file only draws it.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';
import DashboardLayout from '@/components/DashboardLayout';
import AdminBreadcrumb from '@/components/admin/AdminBreadcrumb';
import AttributionLinksPanel from '@/components/admin/link-tracking/AttributionLinksPanel';

export default function AdminLinkTrackingPage() {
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

  if (authLoading) {
    return (
      <DashboardLayout role="admin" userName="Admin">
        <div className="flex items-center justify-center py-20 text-gray-500">Loading…</div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout role="admin" userName="Admin">
      <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
        <AdminBreadcrumb items={[{ label: 'Growth' }, { label: 'Attribution Links' }]} />

        <header className="mt-4 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">Attribution Links</h1>
            <p className="mt-1 max-w-2xl text-sm text-gray-600">
              See which links bring people in, who signs up and who pays for a class.
            </p>
          </div>
          <Link href="/admin/link-tracking/new" className="rounded-lg bg-itutor-green px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-600">
            + New link
          </Link>
        </header>

        <div className="mt-6">
          <AttributionLinksPanel origin={origin} />
        </div>
      </div>
    </DashboardLayout>
  );
}
