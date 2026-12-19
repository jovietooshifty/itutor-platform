import FinanceGate from '@/components/admin/finance/FinanceGate';
import RulesView from '@/components/admin/finance/RulesView';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinanceRulesPage() {
  return (
    <FinanceGate active="rules">
      <RulesView />
    </FinanceGate>
  );
}
