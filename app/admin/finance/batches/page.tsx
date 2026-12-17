import FinanceGate from '@/components/admin/finance/FinanceGate';
import BatchesView from '@/components/admin/finance/BatchesView';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinanceBatchesPage() {
  return (
    <FinanceGate active="batches">
      <BatchesView />
    </FinanceGate>
  );
}
