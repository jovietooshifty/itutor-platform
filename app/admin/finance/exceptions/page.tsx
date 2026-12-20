import FinanceGate from '@/components/admin/finance/FinanceGate';
import ExceptionsView from '@/components/admin/finance/ExceptionsView';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinanceExceptionsPage() {
  return (
    <FinanceGate active="exceptions">
      <ExceptionsView />
    </FinanceGate>
  );
}
