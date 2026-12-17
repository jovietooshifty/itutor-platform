import FinanceGate from '@/components/admin/finance/FinanceGate';
import OverviewView from '@/components/admin/finance/OverviewView';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinanceOverviewPage() {
  return (
    <FinanceGate active="overview">
      <OverviewView />
    </FinanceGate>
  );
}
