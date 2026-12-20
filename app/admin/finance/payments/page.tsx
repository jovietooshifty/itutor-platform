import FinanceGate from '@/components/admin/finance/FinanceGate';
import PaymentsView from '@/components/admin/finance/PaymentsView';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinancePaymentsPage() {
  return (
    <FinanceGate active="payments">
      <PaymentsView />
    </FinanceGate>
  );
}
