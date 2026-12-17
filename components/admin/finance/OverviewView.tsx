'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { formatCount, formatDate, formatTtd } from '@/lib/finance/money';
import { financeFetch } from './financeFetch';
import { ConfirmDialog, ErrorBox, NoticeBox } from './Modal';
import { TONE_ROW, TonePill } from './ToneKey';

type Overview = {
  today: string;
  owedNow: number;
  overdue: number;
  dueIn7: number;
  waitingToSend: { count: number; total: number };
  tutorPayPerMonth: number;
  needsAction: {
    tutorId: string;
    tutorName: string;
    amount: number;
    overdue: number;
    lineIds: string[];
    oldestDue: string;
    onHold: boolean;
  }[];
};

function Card({ label, value, sub, tone, href }: { label: string; value: string; sub?: string; tone?: 'red' | 'amber' | 'navy'; href?: string }) {
  const toneCls =
    tone === 'red' ? 'border-red-200 bg-red-50' : tone === 'amber' ? 'border-amber-200 bg-amber-50' : tone === 'navy' ? 'border-fin-navy bg-fin-navy text-white' : 'border-gray-200 bg-white';
  const body = (
    <div className={`h-full rounded-2xl border px-4 py-3 ${toneCls}`}>
      <div className={`text-xs font-medium uppercase tracking-wide ${tone === 'navy' ? 'text-white/60' : 'text-gray-500'}`}>{label}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums ${tone === 'navy' ? 'text-fin-green' : 'text-fin-navy'}`}>{value}</div>
      {sub && <div className={`text-xs ${tone === 'navy' ? 'text-white/60' : 'text-gray-500'}`}>{sub}</div>}
    </div>
  );
  return href ? <Link href={href} className="block hover:brightness-[0.98]">{body}</Link> : body;
}

export default function OverviewView() {
  const [d, setD] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [paying, setPaying] = useState<Overview['needsAction'][number] | null>(null);

  const load = useCallback(async () => {
    try {
      setD(await financeFetch<Overview>('/api/admin/finance/overview'));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-5">
      <ErrorBox>{error}</ErrorBox>
      <NoticeBox onClose={() => setNotice(null)}>{notice}</NoticeBox>

      {d && (
        <div className={`rounded-2xl px-5 py-5 ${d.overdue > 0 ? 'bg-red-600 text-white' : 'bg-emerald-50 text-fin-navy ring-1 ring-fin-green/40'}`}>
          <h2 className="text-2xl font-semibold">
            {d.overdue > 0 ? `${formatTtd(d.overdue)} of tutor pay is overdue` : 'Every tutor payout is on time'}
          </h2>
          <p className={`mt-1 text-sm ${d.overdue > 0 ? 'text-white/80' : 'text-gray-600'}`}>
            {d.overdue > 0 ? 'Pay it from the table below or the Tracker.' : 'Nothing owed to a tutor is past its due date.'}
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Card label="Owed to tutors now" value={formatTtd(d?.owedNow)} href="/admin/finance/tracker" />
        <Card label="Overdue" value={formatTtd(d?.overdue)} tone={d?.overdue ? 'red' : undefined} href="/admin/finance/tracker" />
        <Card label="Due in 7 days" value={formatTtd(d?.dueIn7)} tone={d?.dueIn7 ? 'amber' : undefined} href="/admin/finance/tracker" />
        <Card
          label="Payouts waiting to be sent"
          value={formatTtd(d?.waitingToSend.total)}
          sub={d?.waitingToSend.count ? `${formatCount(d.waitingToSend.count)} prepared` : undefined}
          href="/admin/finance/payouts"
        />
        <Card label="Tutor pay per month" value={formatTtd(d?.tutorPayPerMonth)} sub="Active subscriptions" tone="navy" />
      </div>

      <section className="rounded-2xl border border-gray-200 bg-white">
        <header className="border-b border-gray-100 px-5 py-3">
          <h3 className="font-semibold text-fin-navy">Needs action this week</h3>
          <p className="text-xs text-gray-500">Tutors with pay due in the next 7 days or overdue, not yet in a payout.</p>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-5 py-2">Tutor</th>
                <th className="px-5 py-2">Oldest due</th>
                <th className="px-5 py-2 text-right">Overdue</th>
                <th className="px-5 py-2 text-right">To pay</th>
                <th className="px-5 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {d && d.needsAction.length === 0 && (
                <tr><td colSpan={5} className="px-5 py-6 text-center text-gray-400">Nothing to pay this week.</td></tr>
              )}
              {d?.needsAction.map((n) => {
                const tone = n.onHold ? 'amber' : n.oldestDue <= d.today ? 'red' : 'amber';
                return (
                  <tr key={n.tutorId} className={TONE_ROW[tone]}>
                    <td className="px-5 py-2 font-medium">{n.tutorName}</td>
                    <td className="px-5 py-2 whitespace-nowrap">{formatDate(n.oldestDue)}</td>
                    <td className="px-5 py-2 text-right tabular-nums">{formatTtd(n.overdue)}</td>
                    <td className="px-5 py-2 text-right font-semibold tabular-nums">{formatTtd(n.amount)}</td>
                    <td className="px-5 py-2 text-right">
                      {n.onHold ? (
                        <TonePill tone="amber" label="On hold" />
                      ) : (
                        <button type="button" onClick={() => setPaying(n)} className="rounded-lg bg-fin-green px-3 py-1 text-sm font-semibold text-fin-navy">
                          Pay
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {paying && (
        <ConfirmDialog
          title={`Pay ${paying.tutorName}`}
          confirmLabel="Prepare payout"
          onClose={() => setPaying(null)}
          message={
            <p>
              Prepare a payout of <strong>{formatTtd(paying.amount)}</strong> ({paying.lineIds.length} line{paying.lineIds.length === 1 ? '' : 's'} due by{' '}
              {formatDate(paying.oldestDue)} or in the next 7 days)? Any advance they owe is taken off. You then pay it at the bank and mark it sent.
            </p>
          }
          onConfirm={async () => {
            const r = await financeFetch<any>('/api/admin/finance/payouts/pay-lines', {
              method: 'POST',
              body: JSON.stringify({ lineIds: paying.lineIds }),
            });
            setPaying(null);
            setNotice(`Prepared ${formatTtd(r.total)} for ${paying.tutorName}. Pay it at the bank, then mark it sent on Payout batches.`);
            await load();
          }}
        />
      )}
    </div>
  );
}
