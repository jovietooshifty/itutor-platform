'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDate, formatDateTime, formatMoney } from '@/lib/finance/money';
import { batchTone } from '@/lib/finance/status';
import ToneKey, { TONE_ROW, TonePill } from './ToneKey';
import { financeFetch } from './financeFetch';
import { ConfirmDialog, ErrorBox, NoticeBox, inputCls } from './Modal';
import CsvModal from './CsvModal';
import { todayTt } from './PayoutsView';

type Batch = {
  id: string;
  status: string;
  currency: 'TTD' | 'USD';
  total: number;
  payout_count: number;
  csv_filename: string | null;
  note: string | null;
  created_at: string;
  sent_at: string | null;
  tutors: string[];
  prepared: number;
  sent: number;
};

export default function BatchesView() {
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [sending, setSending] = useState<Batch | null>(null);
  const [paidOn, setPaidOn] = useState(todayTt());

  const load = useCallback(async () => {
    try {
      setBatches((await financeFetch<{ batches: Batch[] }>('/api/admin/finance/batches')).batches);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold text-fin-navy">Payout batches</h2>
        <p className="text-sm text-gray-500">Each batch keeps the CSV made when it was prepared, also after it is sent.</p>
      </div>
      <NoticeBox onClose={() => setNotice(null)}>{notice}</NoticeBox>
      <ErrorBox>{error}</ErrorBox>
      <div className="flex justify-end">
        <ToneKey tones={['amber', 'green', 'grey']} labels={{ amber: 'Prepared / partly sent', green: 'Sent', grey: 'Cancelled' }} />
      </div>

      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-3 py-3">Date</th>
              <th className="px-3 py-3">Tutors</th>
              <th className="px-3 py-3 text-right">Total</th>
              <th className="px-3 py-3">Status</th>
              <th className="px-3 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {!batches && <tr><td colSpan={5} className="px-4 py-10 text-center text-gray-400">Loading…</td></tr>}
            {batches && batches.length === 0 && <tr><td colSpan={5} className="px-4 py-10 text-center text-gray-400">No batches yet. Pay lines from the Tracker.</td></tr>}
            {batches?.map((b) => {
              const t = batchTone(b.status);
              return (
                <tr key={b.id} className={TONE_ROW[t.tone]}>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {formatDateTime(b.created_at)}
                    <div className="font-mono text-[11px] text-gray-500">{b.id.slice(0, 8)}</div>
                  </td>
                  <td className="px-3 py-2">
                    {b.tutors.join(', ') || '—'}
                    <div className="text-[11px] text-gray-500">
                      {b.payout_count} payout{b.payout_count === 1 ? '' : 's'}
                      {b.sent > 0 && b.prepared > 0 ? ` · ${b.sent} sent, ${b.prepared} waiting` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatMoney(b.total, b.currency)}
                    <div className="text-[11px] text-gray-500">{b.currency} batch</div></td>
                  <td className="px-3 py-2">
                    <TonePill tone={t.tone} label={t.label} />
                    {b.sent_at && <div className="text-[11px] text-gray-500">{formatDate(b.sent_at)}</div>}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <div className="flex justify-end gap-3">
                      <button type="button" onClick={() => setCsv(b.id)} className="text-sm font-semibold text-fin-navy underline underline-offset-2">
                        View CSV
                      </button>
                      {b.prepared > 0 && (
                        <button type="button" onClick={() => { setPaidOn(todayTt()); setSending(b); }} className="text-sm font-semibold text-emerald-700 underline underline-offset-2">
                          Mark all sent
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {csv && <CsvModal batchId={csv} onClose={() => setCsv(null)} />}

      {sending && (
        <ConfirmDialog
          title="Mark all sent"
          confirmLabel="Yes, all were sent"
          onClose={() => setSending(null)}
          message={
            <p>
              Confirm you have paid all {sending.prepared} prepared payout{sending.prepared === 1 ? '' : 's'} in this batch at the bank
              ({sending.tutors.join(', ')}). Their lines become paid and can never be changed.
            </p>
          }
          onConfirm={async () => {
            const r = await financeFetch<{ marked: number }>(`/api/admin/finance/batches/${sending.id}/sent`, {
              method: 'POST',
              body: JSON.stringify({ paidOn }),
            });
            setSending(null);
            setNotice(`Marked ${r.marked} payout${r.marked === 1 ? '' : 's'} as sent.`);
            await load();
          }}
        >
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Date paid</span>
            <input type="date" max={todayTt()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className={inputCls} />
          </label>
        </ConfirmDialog>
      )}
    </div>
  );
}
