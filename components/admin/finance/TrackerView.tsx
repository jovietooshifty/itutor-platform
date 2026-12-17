'use client';

import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { formatDate, formatTtd, roundTtd } from '@/lib/finance/money';
import { paymentLineTone } from '@/lib/finance/status';
import ToneKey, { TONE_ROW, TonePill } from './ToneKey';
import { financeFetch } from './financeFetch';
import { ConfirmDialog, ErrorBox, NoticeBox, btnPrimary, btnSecondary } from './Modal';

type Filter = 'open' | 'overdue' | 'due7' | 'paid';

type Row = {
  id: string;
  tutor_id: string | null;
  tutor_name: string;
  student_name: string;
  class_name: string | null;
  paid_at: string;
  due_date: string;
  tutor_amount_ttd: number;
  allocated_ttd: number;
  paid_ttd: number;
  remaining_ttd: number;
  payout_status: string;
  on_hold: boolean;
  payable: boolean;
};

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'open', label: 'All open' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'due7', label: 'Due in 7 days' },
  { key: 'paid', label: 'Paid' },
];

function addDays(date: string, days: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export default function TrackerView() {
  const [filter, setFilter] = useState<Filter>('open');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [today, setToday] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<ReactNode>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmIds, setConfirmIds] = useState<string[] | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await financeFetch<{ rows: Row[]; today: string }>(`/api/admin/finance/tracker?filter=${filter}`);
      setRows(r.rows);
      setToday(r.today);
      setSelected((s) => new Set(Array.from(s).filter((id) => r.rows.some((x) => x.id === id && x.payable))));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [filter]);

  useEffect(() => {
    load();
  }, [load]);

  const payable = useMemo(() => (rows ?? []).filter((r) => r.payable), [rows]);
  const selectedRows = payable.filter((r) => selected.has(r.id));
  const selectedTotal = roundTtd(selectedRows.reduce((s, r) => s + r.remaining_ttd, 0));
  const allTicked = payable.length > 0 && payable.every((r) => selected.has(r.id));

  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  function tickEverythingDue() {
    const limit = addDays(today, 7);
    setSelected(new Set(payable.filter((r) => r.due_date <= limit).map((r) => r.id)));
  }

  const confirmRows = (rows ?? []).filter((r) => confirmIds?.includes(r.id));
  const byTutor = new Map<string, { name: string; total: number; count: number }>();
  for (const r of confirmRows) {
    const t = byTutor.get(r.tutor_id!) ?? { name: r.tutor_name, total: 0, count: 0 };
    t.total = roundTtd(t.total + r.remaining_ttd);
    t.count += 1;
    byTutor.set(r.tutor_id!, t);
  }

  return (
    <div className="space-y-4 pb-24">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-fin-navy">Payout tracker</h2>
          <p className="text-sm text-gray-500">Every line owed to a tutor, by due date. Nothing is sent from here: you pay at the bank, then mark it sent on Payouts.</p>
        </div>
        {filter !== 'paid' && (
          <button type="button" onClick={tickEverythingDue} disabled={!today} className={btnPrimary}>
            Pay everything due
          </button>
        )}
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
            </button>
          ))}
        </div>
        <ToneKey />
      </div>

      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
            <tr>
              <th className="w-10 px-3 py-3">
                {filter !== 'paid' && (
                  <input
                    type="checkbox"
                    aria-label="Select all open lines"
                    checked={allTicked}
                    disabled={payable.length === 0}
                    onChange={() => setSelected(allTicked ? new Set() : new Set(payable.map((r) => r.id)))}
                    className="h-4 w-4 accent-fin-green"
                  />
                )}
              </th>
              <th className="px-3 py-3">Due date</th>
              <th className="px-3 py-3">Tutor</th>
              <th className="px-3 py-3">Student and class</th>
              <th className="px-3 py-3">Student paid on</th>
              <th className="px-3 py-3 text-right">Tutor gets</th>
              <th className="px-3 py-3">Status</th>
              <th className="px-3 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {!rows && <tr><td colSpan={8} className="px-4 py-10 text-center text-gray-400">Loading…</td></tr>}
            {rows && rows.length === 0 && (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-gray-400">Nothing here.</td></tr>
            )}
            {rows?.map((r) => {
              const t = paymentLineTone(r, Date.now(), { onHold: r.on_hold });
              return (
                <tr key={r.id} className={TONE_ROW[t.tone]}>
                  <td className="px-3 py-2">
                    {r.payable && (
                      <input
                        type="checkbox"
                        aria-label={`Select line due ${r.due_date} for ${r.tutor_name}`}
                        checked={selected.has(r.id)}
                        onChange={() => toggle(r.id)}
                        className="h-4 w-4 accent-fin-green"
                      />
                    )}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap font-medium">{formatDate(r.due_date)}</td>
                  <td className="px-3 py-2">{r.tutor_name}</td>
                  <td className="px-3 py-2">
                    <div>{r.student_name}</div>
                    <div className="text-xs text-gray-500">{r.class_name || '—'}</div>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.paid_at)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatTtd(filter === 'paid' ? r.tutor_amount_ttd : r.remaining_ttd || r.tutor_amount_ttd - r.paid_ttd)}
                    {r.remaining_ttd > 0 && r.remaining_ttd < r.tutor_amount_ttd && (
                      <div className="text-[11px] text-gray-500">of {formatTtd(r.tutor_amount_ttd)}</div>
                    )}
                  </td>
                  <td className="px-3 py-2"><TonePill tone={t.tone} label={t.label} /></td>
                  <td className="px-3 py-2 text-right">
                    {r.payable && (
                      <button type="button" onClick={() => setConfirmIds([r.id])} className="text-sm font-semibold text-fin-navy underline underline-offset-2">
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

      {selectedRows.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-[90] border-t border-gray-200 bg-white/95 px-4 py-3 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] backdrop-blur lg:left-[240px]">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
            <div className="text-sm">
              <strong>{selectedRows.length}</strong> ticked · <strong className="tabular-nums">{formatTtd(selectedTotal)}</strong>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setSelected(new Set())} className={btnSecondary}>Clear</button>
              <button type="button" onClick={() => setConfirmIds(selectedRows.map((r) => r.id))} className={btnPrimary}>
                Pay selected as one batch
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmIds && (
        <ConfirmDialog
          title={confirmIds.length === 1 ? 'Pay this line' : 'Pay selected as one batch'}
          confirmLabel="Prepare payout"
          onClose={() => setConfirmIds(null)}
          onConfirm={async () => {
            const r = await financeFetch<any>('/api/admin/finance/payouts/pay-lines', {
              method: 'POST',
              body: JSON.stringify({ lineIds: confirmIds }),
            });
            setConfirmIds(null);
            setSelected(new Set());
            setNotice(
              <>
                Prepared {r.payouts} payout{r.payouts === 1 ? '' : 's'} totalling {formatTtd(r.total)}. Pay at the bank, then{' '}
                <Link href="/admin/finance/batches" className="font-semibold underline">mark it sent</Link>.
              </>
            );
            await load();
          }}
          message={
            <div className="space-y-2">
              <p>This prepares one payout per tutor in one batch, with a CSV. No money moves until you pay at the bank.</p>
              <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
                {Array.from(byTutor.values()).map((t) => (
                  <li key={t.name} className="flex justify-between px-3 py-2">
                    <span>{t.name} <span className="text-gray-500">({t.count} line{t.count === 1 ? '' : 's'})</span></span>
                    <span className="font-semibold tabular-nums">{formatTtd(t.total)}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-gray-500">Any advance a tutor owes is taken off their payout.</p>
            </div>
          }
        />
      )}
    </div>
  );
}
