import FinanceGate from '@/components/admin/finance/FinanceGate';
import CreditsView from '@/components/admin/finance/CreditsView';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinanceCreditsPage() {
  return (
    <FinanceGate active="credits">
      <CreditsView />
    </FinanceGate>
  );
}
