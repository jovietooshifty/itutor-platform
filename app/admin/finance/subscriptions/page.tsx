import FinanceGate from '@/components/admin/finance/FinanceGate';
import SubscriptionsView from '@/components/admin/finance/SubscriptionsView';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinanceSubscriptionsPage() {
  return (
    <FinanceGate active="subscriptions">
      <SubscriptionsView />
    </FinanceGate>
  );
}
