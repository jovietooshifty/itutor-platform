import FinanceGate from '@/components/admin/finance/FinanceGate';
import ComingLater from '@/components/admin/finance/ComingLater';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinanceActivityPage() {
  return (
    <FinanceGate active="activity">
      <ComingLater title="Activity log" />
    </FinanceGate>
  );
}
