'use client';

/**
 * The switch at the top of the parent Classes tab: Classes | Billing.
 *
 * Owner, 13 Dec 2026 (P8): a class row and its billing row were the same class
 * shown twice on two tabs, so the two became one tab and Billing's tab slot went
 * to Messages. Each half is still its own route (/parent/my-classes and
 * /parent/billing), so a refresh, a shared link and the back button behave, and
 * every old link into either still lands. This only moves between them.
 */

import { useRouter } from 'next/navigation';
import { Segmented } from '@/components/ui';

export function ClassesBillingSwitch({ value }: { value: 'classes' | 'billing' }) {
  const router = useRouter();
  return (
    <Segmented<'classes' | 'billing'>
      label="Classes or billing"
      value={value}
      onChange={(id) => {
        if (id === value) return;
        router.push(id === 'billing' ? '/parent/billing' : '/parent/my-classes');
      }}
      options={[
        { id: 'classes', label: 'Classes' },
        { id: 'billing', label: 'Billing' },
      ]}
      className="mb-ds-card w-full max-w-[420px] [&_button]:min-h-[44px]"
    />
  );
}

export default ClassesBillingSwitch;
