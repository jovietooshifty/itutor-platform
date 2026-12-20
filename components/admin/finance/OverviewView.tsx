'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { type Currency, formatCount, formatDate, formatMoney, formatTtd } from '@/lib/finance/money';
import { describeBatches, financeFetch } from './financeFetch';
import { ConfirmDialog, ErrorBox, NoticeBox } from './Modal';
import { TONE_ROW, TonePill } from './ToneKey';

type M = Record<Currency, number>;
type Overview = {
  today: string;
  owedNow: M;
  overdue: M;
  dueIn7: M;
  amountMissing: number;
  waitingToSend: Record<Currency, { count: number; total: number }>;
  tutorPayPerMonth: number;
  needsPayingInUsd: { total: number; tutors: number };
  exceptionsCount: number;
  needsAction: {
    tutorId: string;
    tutorName: string;
    currency: Currency;
    amount: number;
    overdue: number;
    lineIds: string[];
    oldestDue: string;
    onHold: boolean;
  }[];
};

/** "TT$100.00 · US$40.00" — the two currencies side by side, never summed. */
const pair = (m?: M) => {
  if (!m) return '—';
  const parts = (['TTD', 'USD'] as Currency[]).filter((c) => m[c]).map((c) => formatMoney(m[c], c));
  return parts.length ? parts.join(' · ') : '—';
};

function Card({ label, value, sub, tone, href }: { label: string; value: string; sub?: string; tone?: 'red' | 'amber' | 'navy'; href?: string }) {
  const toneCls =
    tone === 'red' ? 'border-red-200 bg-red-50' : tone === 'amber' ? 'border-amber-200 bg-amber-50' : tone === 'navy' ? 'border-fin-navy bg-fin-navy text-white' : 'border-gray-200 bg-white';
  const body = (
    <div className={`h-full rounded-2xl border px-4 py-3 ${toneCls}`}>
      <div className={`text-xs font-medium uppercase tracking-wide ${tone === 'navy' ? 'text-white/60' : 'text-gray-500'}`}>{label}</div>
      <div className={`mt-1 text-lg font-semibold tabular-nums ${tone === 'navy' ? 'text-fin-green' : 'text-fin-navy'}`}>{value}</div>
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

  const anyOverdue = !!d && (d.overdue.TTD > 0 || d.overdue.USD > 0);
  const waiting = d ? { TTD: d.waitingToSend.TTD.total, USD: d.waitingToSend.USD.total } : undefined;
  const waitingCount = d ? d.waitingToSend.TTD.count + d.waitingToSend.USD.count : 0;

  return (
    <div className="space-y-5">
      <ErrorBox>{error}</ErrorBox>
      <NoticeBox onClose={() => setNotice(null)}>{notice}</NoticeBox>

      {d && (
        <div className={`rounded-2xl px-5 py-5 ${anyOverdue ? 'bg-red-600 text-white' : 'bg-emerald-50 text-fin-navy ring-1 ring-fin-green/40'}`}>
          <h2 className="text-2xl font-semibold">
            {anyOverdue ? `${pair(d.overdue)} of tutor pay is overdue` : 'Every tutor payout is on time'}
          </h2>
          <p className={`mt-1 text-sm ${anyOverdue ? 'text-white/80' : 'text-gray-600'}`}>
            {anyOverdue ? 'Pay it from the table below or the Tracker.' : 'Nothing owed to a tutor is past its due date.'}
          </p>
        </div>
      )}

      {d && d.exceptionsCount > 0 && (
        <Link href="/admin/finance/exceptions" className="flex items-center justify-between rounded-2xl border border-amber-300 bg-amber-50 px-5 py-3 text-amber-900 hover:brightness-[0.98]">
          <span>
            <strong>{formatCount(d.exceptionsCount)}</strong> item{d.exceptionsCount === 1 ? '' : 's'} need a person
            {d.amountMissing ? ` (including ${d.amountMissing} line${d.amountMissing === 1 ? '' : 's'} with an amount missing)` : ''}.
          </span>
          <span className="font-semibold underline">Open Exceptions</span>
        </Link>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Card label="Owed to tutors now" value={pair(d?.owedNow)} href="/admin/finance/tracker" />
        <Card label="Overdue" value={pair(d?.overdue)} tone={anyOverdue ? 'red' : undefined} href="/admin/finance/tracker" />
        <Card label="Due in 7 days" value={pair(d?.dueIn7)} tone={d && (d.dueIn7.TTD || d.dueIn7.USD) ? 'amber' : undefined} href="/admin/finance/tracker" />
        <Card
          label="Needs paying in USD"
          value={formatMoney(d?.needsPayingInUsd.total, 'USD')}
          sub={d?.needsPayingInUsd.tutors ? `${formatCount(d.needsPayingInUsd.tutors)} tutor${d.needsPayingInUsd.tutors === 1 ? '' : 's'}, due within 7 days` : undefined}
          href="/admin/finance/tracker"
        />
        <Card
          label="Payouts waiting to be sent"
          value={pair(waiting)}
          sub={waitingCount ? `${formatCount(waitingCount)} prepared` : undefined}
          href="/admin/finance/payouts"
        />
        <Card label="Tutor pay per month" value={formatTtd(d?.tutorPayPerMonth)} sub="Active subscriptions, TTD class prices" tone="navy" />
      </div>

      <section className="rounded-2xl border border-gray-200 bg-white">
        <header className="border-b border-gray-100 px-5 py-3">
          <h3 className="font-semibold text-fin-navy">Needs action this week</h3>
          <p className="text-xs text-gray-500">Tutors with pay due in the next 7 days or overdue, not yet in a payout. One row per tutor and currency.</p>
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
              {d && d.needsAction.length === 0 && <tr><td colSpan={5} className="px-5 py-6 text-center text-gray-400">Nothing to pay this week.</td></tr>}
              {d?.needsAction.map((n) => {
                const tone = n.onHold ? 'amber' : n.oldestDue <= d.today ? 'red' : 'amber';
                return (
                  <tr key={`${n.tutorId}-${n.currency}`} className={TONE_ROW[tone]}>
                    <td className="px-5 py-2 font-medium">{n.tutorName}</td>
                    <td className="px-5 py-2 whitespace-nowrap">{formatDate(n.oldestDue)}</td>
                    <td className="px-5 py-2 text-right tabular-nums">{formatMoney(n.overdue, n.currency)}</td>
                    <td className="px-5 py-2 text-right font-semibold tabular-nums">{formatMoney(n.amount, n.currency)}</td>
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
              Prepare a {paying.currency} payout of <strong>{formatMoney(paying.amount, paying.currency)}</strong> ({paying.lineIds.length} line
              {paying.lineIds.length === 1 ? '' : 's'} due by {formatDate(paying.oldestDue)} or in the next 7 days)? Any advance they owe is taken off. You then pay it at the bank and mark it sent.
            </p>
          }
          onConfirm={async () => {
            const r = await financeFetch<any>('/api/admin/finance/payouts/pay-lines', {
              method: 'POST',
              body: JSON.stringify({ lineIds: paying.lineIds }),
            });
            setPaying(null);
            setNotice(`Prepared ${describeBatches(r.batches)} for ${paying.tutorName}. Pay it at the bank, then mark it sent on Payout batches.`);
            await load();
          }}
        />
      )}
    </div>
  );
}
