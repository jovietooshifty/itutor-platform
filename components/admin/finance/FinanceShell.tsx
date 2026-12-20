'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import DashboardLayout from '@/components/DashboardLayout';

export const FINANCE_TABS = [
  { key: 'overview', href: '/admin/finance', label: 'Overview' },
  { key: 'tracker', href: '/admin/finance/tracker', label: 'Tracker' },
  { key: 'exceptions', href: '/admin/finance/exceptions', label: 'Exceptions' },
  { key: 'payments', href: '/admin/finance/payments', label: 'Payments' },
  { key: 'subscriptions', href: '/admin/finance/subscriptions', label: 'Subscriptions' },
  { key: 'commission', href: '/admin/finance/commission', label: 'Commission' },
  { key: 'payouts', href: '/admin/finance/payouts', label: 'Payouts' },
  { key: 'batches', href: '/admin/finance/batches', label: 'Payout batches' },
  { key: 'wallets', href: '/admin/finance/wallets', label: 'Wallets' },
  { key: 'refunds', href: '/admin/finance/refunds', label: 'Refunds & holds' },
  { key: 'mercury', href: '/admin/finance/mercury', label: 'Mercury' },
  { key: 'credits', href: '/admin/finance/credits', label: 'Credits' },
  { key: 'rules', href: '/admin/finance/rules', label: 'Rules' },
  { key: 'activity', href: '/admin/finance/activity', label: 'Activity log' },
] as const;

export type FinanceTabKey = (typeof FINANCE_TABS)[number]['key'];

function LockButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await fetch('/api/admin/finance/lock', { method: 'POST' }).catch(() => {});
        router.refresh();
      }}
      className="inline-flex items-center gap-2 rounded-lg border border-white/20 px-3 py-1.5 text-sm font-medium text-white hover:bg-white/10 disabled:opacity-60"
    >
      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
        <rect x="5" y="11" width="14" height="10" rx="2" strokeWidth="1.8" />
        <path d="M8 11V7a4 4 0 0 1 8 0v4" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      {busy ? 'Locking…' : 'Lock finance'}
    </button>
  );
}

/** Frame for every unlocked Finance (new) page. */
export default function FinanceShell({
  active,
  expiresAt,
  children,
}: {
  active: FinanceTabKey;
  expiresAt?: number;
  children: ReactNode;
}) {
  const until = expiresAt
    ? new Date(expiresAt).toLocaleString('en-GB', {
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'America/Port_of_Spain',
      })
    : null;

  return (
    <DashboardLayout role="admin" userName="Admin">
      <div className="mx-auto max-w-7xl">
        <div className="mb-5 overflow-hidden rounded-2xl bg-fin-navy text-white">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-fin-green" />
                <h1 className="text-lg font-semibold">Finance (new)</h1>
                <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-300">
                  Stripe test mode
                </span>
              </div>
              {until && <p className="mt-0.5 text-xs text-white/60">Unlocked until {until} (Trinidad time)</p>}
            </div>
            <LockButton />
          </div>
          <nav className="flex gap-1 overflow-x-auto px-3 pb-0" aria-label="Finance sections">
            {FINANCE_TABS.map((t) => (
              <Link
                key={t.key}
                href={t.href}
                className={`whitespace-nowrap rounded-t-lg px-3 py-2 text-sm font-medium transition-colors ${
                  active === t.key ? 'bg-gray-50 text-fin-navy' : 'text-white/70 hover:text-white'
                }`}
              >
                {t.label}
              </Link>
            ))}
          </nav>
        </div>
        {children}
      </div>
    </DashboardLayout>
  );
}
