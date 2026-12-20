'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDate, formatMoney } from '@/lib/finance/money';
import { KIND_LABEL, METHOD_LABEL, type PayoutKind, type PayoutMethod } from '@/lib/finance/payouts';
import { payoutTone } from '@/lib/finance/status';
import ToneKey, { TONE_ROW, TonePill } from './ToneKey';
import { financeFetch } from './financeFetch';
import { ConfirmDialog, ErrorBox, NoticeBox, btnPrimary, btnSecondary, inputCls } from './Modal';
import AmountPayoutModal, { type AmountKind } from './AmountPayoutModal';
import CsvModal from './CsvModal';

type Filter = 'all' | 'prepared' | 'sent' | 'cancelled';

type Payout = {
  id: string;
  batch_id: string | null;
  tutor_id: string;
  tutor_name: string;
  kind: PayoutKind;
  status: 'prepared' | 'sent' | 'cancelled';
  currency: 'TTD' | 'USD';
  amount: number;
  advance_applied: number;
  advance_created: number;
  covers: string | null;
  method: PayoutMethod | null;
  paid_on: string | null;
  note: string | null;
  created_at: string;
  cancel_reason: string | null;
};

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'prepared', label: 'Prepared' },
  { key: 'sent', label: 'Sent' },
  { key: 'cancelled', label: 'Cancelled' },
];

export function todayTt() {
  return new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);
}

export default function PayoutsView() {
  const [filter, setFilter] = useState<Filter>('all');
  const [cur, setCur] = useState<'all' | 'TTD' | 'USD'>('all');
  const [data, setData] = useState<{ payouts: Payout[]; counts: Record<Filter, number> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState<AmountKind | null>(null);
  const [sending, setSending] = useState<Payout | null>(null);
  const [cancelling, setCancelling] = useState<Payout | null>(null);
  const [csvBatch, setCsvBatch] = useState<string | null>(null);
  const [paidOn, setPaidOn] = useState(todayTt());
  const [reason, setReason] = useState('');
  const [cancelMode, setCancelMode] = useState<'reopen' | 'refund'>('reopen');

  const load = useCallback(async () => {
    try {
      setData(await financeFetch(`/api/admin/finance/payouts?filter=${filter}&currency=${cur}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [filter, cur]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-fin-navy">Payouts</h2>
          <p className="text-sm text-gray-500">Prepared payouts are waiting for you to pay them at the bank. Mark each one sent when it has gone.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnSecondary} onClick={() => setForm('part')}>Part payment</button>
          <button type="button" className={btnSecondary} onClick={() => setForm('one_off')}>One-off payout</button>
          <button type="button" className={btnSecondary} onClick={() => setForm('recorded')}>Record a payout made elsewhere</button>
          <a href="/api/admin/finance/payouts/csv" className={btnPrimary}>CSV of every payout</a>
        </div>
      </div>

      <NoticeBox onClose={() => setNotice(null)}>{notice}</NoticeBox>
      <ErrorBox>{error}</ErrorBox>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={`rounded-full px-3 py-1.5 text-sm font-medium ${filter === f.key ? 'bg-fin-navy text-white' : 'bg-white text-gray-700 ring-1 ring-gray-200 hover:bg-gray-50'}`}
            >
              {f.label}
              {data && <span className="ml-1.5 opacity-70">{data.counts[f.key] || '—'}</span>}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <select value={cur} onChange={(e) => setCur(e.target.value as any)} aria-label="Currency" className="rounded-full border-0 bg-white px-3 py-1.5 text-sm ring-1 ring-gray-200">
            <option value="all">TTD and USD</option>
            <option value="TTD">TTD only</option>
            <option value="USD">USD only</option>
          </select>
          <ToneKey tones={['amber', 'green', 'grey']} labels={{ amber: 'Prepared', green: 'Sent', grey: 'Cancelled' }} />
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-3 py-3">Tutor</th>
              <th className="px-3 py-3">Date</th>
              <th className="px-3 py-3">What it covers</th>
              <th className="px-3 py-3 text-right">Amount</th>
              <th className="px-3 py-3">Status</th>
              <th className="px-3 py-3">Batch</th>
              <th className="px-3 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {!data && <tr><td colSpan={7} className="px-4 py-10 text-center text-gray-400">Loading…</td></tr>}
            {data && data.payouts.length === 0 && <tr><td colSpan={7} className="px-4 py-10 text-center text-gray-400">No payouts yet.</td></tr>}
            {data?.payouts.map((p) => {
              const t = payoutTone(p.status);
              return (
                <tr key={p.id} className={TONE_ROW[t.tone]}>
                  <td className="px-3 py-2 font-medium">{p.tutor_name}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {formatDate(p.paid_on ?? p.created_at)}
                    {p.status === 'sent' && p.paid_on && <div className="text-[11px] text-gray-500">paid</div>}
                  </td>
                  <td className="max-w-[340px] px-3 py-2">
                    <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                      {KIND_LABEL[p.kind]}
                      {p.method && p.method !== 'bank_transfer' ? ` · ${METHOD_LABEL[p.method]}` : ''}
                    </div>
                    <div className="line-clamp-2 text-gray-700" title={p.covers ?? ''}>{p.covers || '—'}</div>
                    {p.note && <div className="text-xs text-gray-500">Note: {p.note}</div>}
                    {p.cancel_reason && <div className="text-xs text-gray-500">Cancelled: {p.cancel_reason}</div>}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatMoney(p.amount, p.currency)}</td>
                  <td className="px-3 py-2"><TonePill tone={t.tone} label={t.label} /></td>
                  <td className="px-3 py-2">
                    {p.batch_id ? (
                      <button type="button" onClick={() => setCsvBatch(p.batch_id)} className="font-mono text-xs text-fin-navy underline">
                        {p.batch_id.slice(0, 8)}
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {p.status === 'prepared' && (
                      <div className="flex justify-end gap-3">
                        <button type="button" onClick={() => { setPaidOn(todayTt()); setSending(p); }} className="text-sm font-semibold text-emerald-700 underline underline-offset-2">
                          Mark as sent
                        </button>
                        <button type="button" onClick={() => { setReason(''); setCancelMode('reopen'); setCancelling(p); }} className="text-sm text-gray-600 underline underline-offset-2">
                          Cancel
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {form && (
        <AmountPayoutModal
          kind={form}
          today={todayTt()}
          onClose={() => setForm(null)}
          onDone={async (msg) => {
            setForm(null);
            setNotice(msg);
            await load();
          }}
        />
      )}

      {sending && (
        <ConfirmDialog
          title="Mark as sent"
          confirmLabel="Yes, it was sent"
          onClose={() => setSending(null)}
          message={
            <p>
              Confirm you have paid <strong>{formatMoney(sending.amount, sending.currency)}</strong> to <strong>{sending.tutor_name}</strong> at the bank. Its lines become paid and can never be changed.
            </p>
          }
          onConfirm={async () => {
            await financeFetch(`/api/admin/finance/payouts/${sending.id}/sent`, { method: 'POST', body: JSON.stringify({ paidOn }) });
            setSending(null);
            setNotice(`Marked ${formatMoney(sending.amount, sending.currency)} to ${sending.tutor_name} as sent.`);
            await load();
          }}
        >
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Date paid</span>
            <input type="date" max={todayTt()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className={inputCls} />
          </label>
        </ConfirmDialog>
      )}

      {cancelling && (
        <ConfirmDialog
          title="Cancel payout"
          confirmLabel="Cancel payout"
          danger
          onClose={() => setCancelling(null)}
          message={
            <p>
              Cancel the prepared payout of <strong>{formatMoney(cancelling.amount, cancelling.currency)}</strong> to <strong>{cancelling.tutor_name}</strong>?
            </p>
          }
          onConfirm={async () => {
            if (cancelMode === 'refund' && reason.trim().length < 3) throw new Error('Type a reason for the refunds.');
            const r = await financeFetch<any>(`/api/admin/finance/payouts/${cancelling.id}/cancel`, {
              method: 'POST',
              body: JSON.stringify({ reason, refundStudents: cancelMode === 'refund' }),
            });
            setCancelling(null);
            setNotice(
              cancelMode === 'refund'
                ? `Payout cancelled and ${r.refunded} student refund(s) made in Stripe test mode.` +
                    (r.failed?.length ? ` ${r.failed.length} refund(s) failed; those lines stay open. See Refunds.` : '')
                : 'Payout cancelled. Its lines are open again.'
            );
            await load();
          }}
        >
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Reason (optional)</span>
            <input type="text" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} />
          </label>
          <fieldset className="space-y-2 text-sm">
            <legend className="font-medium text-gray-700">What happens to the lines it covers?</legend>
            <label className="flex items-start gap-2">
              <input type="radio" checked={cancelMode === 'reopen'} onChange={() => setCancelMode('reopen')} className="mt-0.5" />
              <span><strong>Return them to open</strong><span className="block text-gray-500">The tutor is still owed them.</span></span>
            </label>
            <label className="flex items-start gap-2">
              <input type="radio" checked={cancelMode === 'refund'} onChange={() => setCancelMode('refund')} className="mt-0.5" />
              <span><strong>Refund the students it covered</strong><span className="block text-gray-500">Refunds each student in Stripe test mode for the part this payout covered. The tutor is no longer owed it. Needs a reason.</span></span>
            </label>
          </fieldset>
        </ConfirmDialog>
      )}

      {csvBatch && <CsvModal batchId={csvBatch} onClose={() => setCsvBatch(null)} />}
    </div>
  );
}
