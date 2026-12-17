import FinanceGate from '@/components/admin/finance/FinanceGate';
import ComingLater from '@/components/admin/finance/ComingLater';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinanceBatchesPage() {
  return (
    <FinanceGate active="batches">
      <ComingLater title="Payout batches" />
    </FinanceGate>
  );
}
