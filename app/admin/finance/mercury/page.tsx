import FinanceGate from '@/components/admin/finance/FinanceGate';
import MercuryView from '@/components/admin/finance/MercuryView';

// Gate runs on the server on every request (admin + 12-hour finance unlock).
export const dynamic = 'force-dynamic';

export default function FinanceMercuryPage() {
  return (
    <FinanceGate active="mercury">
      <MercuryView />
    </FinanceGate>
  );
}
