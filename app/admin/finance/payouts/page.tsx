import FinanceGate from '@/components/admin/finance/FinanceGate';
import ComingLater from '@/components/admin/finance/ComingLater';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinancePayoutsPage() {
  return (
    <FinanceGate active="payouts">
      <ComingLater title="Payouts" />
    </FinanceGate>
  );
}
