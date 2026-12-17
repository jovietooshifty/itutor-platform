import FinanceGate from '@/components/admin/finance/FinanceGate';
import TrackerView from '@/components/admin/finance/TrackerView';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinanceTrackerPage() {
  return (
    <FinanceGate active="tracker">
      <TrackerView />
    </FinanceGate>
  );
}
