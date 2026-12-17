// Server component. Wraps every /admin/finance page: checks admin + the
// finance unlock on the server for each request, and renders either the page
// or the unlock form. Nothing finance-related reaches the browser while locked.

import type { ReactNode } from 'react';
import { getFinanceGateState } from '@/lib/finance/access';
import FinanceShell, { type FinanceTabKey } from './FinanceShell';
import FinanceUnlock from './FinanceUnlock';

export default async function FinanceGate({
  active,
  children,
}: {
  active: FinanceTabKey;
  children: ReactNode;
}) {
  const gate = await getFinanceGateState();
  if (gate.state !== 'unlocked') return <FinanceUnlock mode={gate.state} />;
  return (
    <FinanceShell active={active} expiresAt={gate.expiresAt}>
      {children}
    </FinanceShell>
  );
}
