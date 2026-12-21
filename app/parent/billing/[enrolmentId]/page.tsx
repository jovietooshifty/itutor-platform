'use client';

// Billing › a class used to open a Payment detail page here. That page is gone
// (owner, 13 Dec 2026, P7): a class's billing now sits under the class itself,
// in the parent's read-only class view. Old links (emails, bookmarks) still
// land: the enrolment is looked up and the parent is sent to its class, opened
// at the billing section. Anything not found goes to Billing.
import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useNewUiOnly } from '@/components/parent/v2/accountKit';

export default function ParentPaymentDetailRedirect() {
  const params = useParams<{ enrolmentId: string }>();
  const router = useRouter();
  const enabled = useNewUiOnly('/parent/settings?section=billing');
  const enrolmentId = params?.enrolmentId;

  useEffect(() => {
    if (!enabled || !enrolmentId) return;
    let cancelled = false;
    (async () => {
      let target = '/parent/billing';
      try {
        const res = await fetch('/api/parent/billing', { cache: 'no-store' });
        if (res.ok) {
          const json = await res.json();
          const sub = ((json.subscriptions ?? []) as Array<{ id: string; groupId: string | null; childId: string }>).find(
            (s) => s.id === enrolmentId
          );
          if (sub?.groupId) target = `/parent/classes/${sub.groupId}?child=${encodeURIComponent(sub.childId)}#billing`;
        }
      } catch {
        // Billing is the honest fallback.
      }
      if (!cancelled) router.replace(target);
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, enrolmentId, router]);

  return null;
}
