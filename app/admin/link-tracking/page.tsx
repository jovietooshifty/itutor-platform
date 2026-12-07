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
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';
import DashboardLayout from '@/components/DashboardLayout';
import AdminBreadcrumb from '@/components/admin/AdminBreadcrumb';
import { Card } from '@/components/admin/demand/DemandUi';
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

        <header className="mt-4">
          <h1 className="text-3xl font-bold text-gray-900">Attribution Links</h1>
          <p className="mt-1 max-w-2xl text-gray-600">
            Every tracked link: our own social links, campaigns, creators, school leads and
            individuals. See how many people each one brings in, how many sign up, and how many
            pay for a class.
          </p>
        </header>

        <div className="mt-6 space-y-6">
          <AttributionLinksPanel origin={origin} />

          <Card title="How these are counted">
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-gray-700">
              <li>
                <strong>Clicks</strong> count every time a link is opened, repeats included.
                Preview cards that Instagram, Facebook and WhatsApp draw for a link are not counted.
              </li>
              <li>
                <strong>Visitors</strong> count different people, by browser. Someone who opens a
                link three times is three clicks and one visitor.
              </li>
              <li>
                <strong>Signups</strong> are accounts whose first tracked link was this one, up to
                90 days after the tap, or who typed the link&apos;s code at signup. Each account
                counts once, for one link. The dates filter signups by when the account was created.
              </li>
              <li>
                <strong>Paid class joins</strong> are a student&apos;s first payment for a class,
                credited to the link followed at checkout (within 90 days) or else the signup link.
                Refunded joins are left out. <strong>Still paying</strong> is how many of those
                students are still paying for that class today.
              </li>
              <li>
                <strong>Free class joins</strong> are classes the student joined without paying,
                credited to their signup link.
              </li>
              <li>
                <strong>Signup → paid</strong> is paid class joins divided by signups.
              </li>
              <li>
                Someone who taps a link on their phone and signs up later on a different device
                cannot be connected to the link.
              </li>
            </ul>
          </Card>
        </div>
      </div>
    </DashboardLayout>
  );
}
