import FinanceGate from '@/components/admin/finance/FinanceGate';
import ActivityView from '@/components/admin/finance/ActivityView';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinanceActivityPage() {
  return (
    <FinanceGate active="activity">
      <ActivityView />
    </FinanceGate>
  );
}
