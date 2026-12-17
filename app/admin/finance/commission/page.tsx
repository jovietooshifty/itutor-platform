import FinanceGate from '@/components/admin/finance/FinanceGate';
import CommissionView from '@/components/admin/finance/CommissionView';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinanceCommissionPage() {
  return (
    <FinanceGate active="commission">
      <CommissionView />
    </FinanceGate>
  );
}
