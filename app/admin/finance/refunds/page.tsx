import FinanceGate from '@/components/admin/finance/FinanceGate';
import RefundsView from '@/components/admin/finance/RefundsView';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinanceRefundsPage() {
  return (
    <FinanceGate active="refunds">
      <RefundsView />
    </FinanceGate>
  );
}
