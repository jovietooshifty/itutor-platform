import FinanceGate from '@/components/admin/finance/FinanceGate';
import PayoutsView from '@/components/admin/finance/PayoutsView';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinancePayoutsPage() {
  return (
    <FinanceGate active="payouts">
      <PayoutsView />
    </FinanceGate>
  );
}
