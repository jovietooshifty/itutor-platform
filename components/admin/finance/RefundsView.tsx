'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { formatDate, formatDateTime, formatTtd } from '@/lib/finance/money';
import ToneKey, { TONE_ROW, TonePill } from './ToneKey';
import { financeFetch } from './financeFetch';
import { ConfirmDialog, ErrorBox, NoticeBox } from './Modal';

type Refund = {
  id: string;
  created_at: string;
  student_name: string;
  tutor_name: string;
  class_name: string | null;
  amount_ttd: number;
  reason: string;
  status: 'succeeded' | 'pending' | 'failed';
  source: 'invoice' | 'payout_cancel';
  tutor_effect: string;
  effect_text: string;
  actor_email: string | null;
  stripe_invoice_id: string;
  note: string | null;
};

type Hold = { tutor_id: string; tutor_name: string; reason: string | null; since: string | null; by: string | null };

export default function RefundsView() {
  const [data, setData] = useState<{ refunds: Refund[]; holds: Hold[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [releasing, setReleasing] = useState<Hold | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await financeFetch('/api/admin/finance/refunds'));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-6">
      <ErrorBox>{error}</ErrorBox>
      <NoticeBox onClose={() => setNotice(null)}>{notice}</NoticeBox>

      <section className="rounded-2xl border border-gray-200 bg-white">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-5 py-3">
          <div>
            <h2 className="font-semibold text-fin-navy">Refunds</h2>
            <p className="text-xs text-gray-500">
              To refund, open a subscription on{' '}
              <Link href="/admin/finance/subscriptions" className="underline">Subscriptions</Link> and use Refund on an invoice, or cancel a
              prepared payout by refunding on <Link href="/admin/finance/payouts" className="underline">Payouts</Link>.
            </p>
          </div>
          <ToneKey tones={['green', 'grey']} labels={{ green: 'Done', grey: 'Failed' }} />
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Student</th>
                <th className="px-3 py-2">Class</th>
                <th className="px-3 py-2">Tutor</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2">Reason</th>
                <th className="px-3 py-2">Who</th>
                <th className="px-3 py-2">Tutor’s money</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {!data && <tr><td colSpan={8} className="px-4 py-10 text-center text-gray-400">Loading…</td></tr>}
              {data && data.refunds.length === 0 && <tr><td colSpan={8} className="px-4 py-10 text-center text-gray-400">No refunds yet.</td></tr>}
              {data?.refunds.map((r) => {
                const tone = r.status === 'failed' ? 'grey' : 'green';
                return (
                  <tr key={r.id} className={TONE_ROW[tone]}>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {formatDateTime(r.created_at)}
                      <div className="mt-0.5"><TonePill tone={tone} label={r.status === 'failed' ? 'Failed' : r.status === 'pending' ? 'Done (pending at Stripe)' : 'Done'} /></div>
                    </td>
                    <td className="px-3 py-2">{r.student_name}</td>
                    <td className="px-3 py-2">{r.class_name || '—'}</td>
                    <td className="px-3 py-2">{r.tutor_name}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatTtd(r.amount_ttd)}</td>
                    <td className="max-w-[220px] px-3 py-2">
                      {r.reason}
                      {r.source === 'payout_cancel' && <div className="text-[11px] text-gray-500">Cancel by refunding</div>}
                    </td>
                    <td className="px-3 py-2 text-xs">{r.actor_email ?? '—'}</td>
                    <td className={`max-w-[260px] px-3 py-2 text-xs ${r.tutor_effect === 'needs_review' ? 'font-semibold text-red-700' : ''}`}>
                      {r.effect_text}
                      {r.note && <div className="text-gray-500">{r.note}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-2xl border border-gray-200 bg-white">
        <header className="border-b border-gray-100 px-5 py-3">
          <h2 className="font-semibold text-fin-navy">Tutors on hold</h2>
          <p className="text-xs text-gray-500">They keep earning, but nothing can be paid to them until released. Put a hold on from Wallets.</p>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-5 py-2">Tutor</th>
                <th className="px-5 py-2">Reason</th>
                <th className="px-5 py-2">Since</th>
                <th className="px-5 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data && data.holds.length === 0 && <tr><td colSpan={4} className="px-5 py-6 text-center text-gray-400">No tutors on hold.</td></tr>}
              {data?.holds.map((h) => (
                <tr key={h.tutor_id} className={TONE_ROW.amber}>
                  <td className="px-5 py-2 font-medium">{h.tutor_name}</td>
                  <td className="px-5 py-2">{h.reason || '—'}</td>
                  <td className="px-5 py-2 whitespace-nowrap">
                    {formatDate(h.since)}
                    {h.by && <div className="text-[11px] text-gray-500">by {h.by}</div>}
                  </td>
                  <td className="px-5 py-2 text-right">
                    <button type="button" onClick={() => setReleasing(h)} className="rounded-lg bg-fin-green px-3 py-1 text-sm font-semibold text-fin-navy">
                      Release
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {releasing && (
        <ConfirmDialog
          title="Release hold"
          confirmLabel="Release hold"
          onClose={() => setReleasing(null)}
          message={<p>Release the hold on <strong>{releasing.tutor_name}</strong>? They can be paid again straight away.</p>}
          onConfirm={async () => {
            await financeFetch(`/api/admin/finance/wallets/${releasing.tutor_id}/hold`, { method: 'POST', body: JSON.stringify({ on: false }) });
            setReleasing(null);
            setNotice(`Released the hold on ${releasing.tutor_name}.`);
            await load();
          }}
        />
      )}
    </div>
  );
}
