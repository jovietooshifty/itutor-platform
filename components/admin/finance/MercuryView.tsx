'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDate, formatDateTime, formatMoney } from '@/lib/finance/money';
import { financeFetch } from './financeFetch';
import { ConfirmDialog, ErrorBox, Modal, NoticeBox, btnPrimary, btnSecondary } from './Modal';
import { TONE_ROW, TonePill } from './ToneKey';

type Deposit = {
  id: string;
  posted_date: string;
  amount: number;
  currency: string;
  description: string | null;
  reference: string | null;
  match_type: string | null;
  ignored: boolean;
  match: { lineId: string; student: string; tutor: string; className: string | null; paidAt: string; dueDate: string } | null;
};
type Unmatched = {
  lineId: string;
  student: string;
  tutor: string;
  className: string | null;
  paidAt: string;
  source: string;
  amounts: { currency: string; amount: number; label: string }[];
};

export default function MercuryView() {
  const [data, setData] = useState<{ deposits: Deposit[]; unmatchedPayments: Unmatched[]; imports: any[] } | null>(null);
  const [tab, setTab] = useState<'unmatched' | 'matched' | 'payments'>('unmatched');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [matching, setMatching] = useState<Deposit | null>(null);
  const [unmatching, setUnmatching] = useState<Deposit | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await financeFetch('/api/admin/finance/mercury'));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function upload(file: File) {
    setUploading(true);
    setError(null);
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('The file is too large (5 MB at most).');
      const text = await file.text();
      const r = await financeFetch<any>('/api/admin/finance/mercury/import', { method: 'POST', body: JSON.stringify({ filename: file.name, text }) });
      setNotice(`Imported ${r.rows} row(s): ${r.newCount} new, ${r.rows - r.newCount} already imported, ${r.skipped} skipped (failed or unreadable). ${r.matched} deposit(s) matched.`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  const unmatched = (data?.deposits ?? []).filter((d) => !d.match && !d.ignored);
  const matched = (data?.deposits ?? []).filter((d) => d.match);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-fin-navy">Mercury matching</h2>
          <p className="text-sm text-gray-500">
            Upload a CSV exported from Mercury. Each student payment is matched to the deposit it landed as, by amount and date. A matched payment is due 14 days from the day it landed. No Mercury login or API is used.
          </p>
        </div>
        <label className={`${btnPrimary} cursor-pointer`}>
          {uploading ? 'Importing…' : 'Import Mercury transactions'}
          <input
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            disabled={uploading}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) upload(f);
            }}
          />
        </label>
      </div>
      <NoticeBox onClose={() => setNotice(null)}>{notice}</NoticeBox>
      <ErrorBox>{error}</ErrorBox>

      <div className="flex flex-wrap gap-2" role="tablist">
        {[
          ['unmatched', `Unmatched deposits (${unmatched.length})`],
          ['payments', `Unmatched payments (${data?.unmatchedPayments.length ?? 0})`],
          ['matched', `Matched (${matched.length})`],
        ].map(([k, label]) => (
          <button key={k} type="button" onClick={() => setTab(k as any)} className={`rounded-full px-3 py-1.5 text-sm font-medium ${tab === k ? 'bg-fin-navy text-white' : 'bg-white ring-1 ring-gray-200'}`}>
            {label}
          </button>
        ))}
      </div>

      {tab !== 'payments' && (
        <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-3 py-3">Landed</th>
                <th className="px-3 py-3 text-right">Amount</th>
                <th className="px-3 py-3">Description</th>
                <th className="px-3 py-3">Matched to</th>
                <th className="px-3 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {!data && <tr><td colSpan={5} className="px-4 py-10 text-center text-gray-400">Loading…</td></tr>}
              {(tab === 'unmatched' ? unmatched : matched).map((d) => (
                <tr key={d.id} className={TONE_ROW[d.match ? 'green' : 'amber']}>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(d.posted_date)}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatMoney(d.amount, d.currency)}</td>
                  <td className="px-3 py-2">{d.description || '—'}{d.reference && <div className="text-[11px] text-gray-500">{d.reference}</div>}</td>
                  <td className="px-3 py-2">
                    {d.match ? (
                      <>
                        {d.match.student} → {d.match.tutor} · {d.match.className || 'Class'}
                        <div className="text-[11px] text-gray-500">
                          Paid {formatDate(d.match.paidAt)} · now due {formatDate(d.match.dueDate)} · <TonePill tone="green" label={d.match_type === 'manual' ? 'Matched by hand' : 'Matched'} />
                        </div>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {d.match ? (
                      <button type="button" onClick={() => setUnmatching(d)} className="text-gray-600 underline">Unmatch</button>
                    ) : (
                      <button type="button" onClick={() => setMatching(d)} className="font-semibold text-fin-navy underline">Match by hand</button>
                    )}
                  </td>
                </tr>
              ))}
              {data && (tab === 'unmatched' ? unmatched : matched).length === 0 && (
                <tr><td colSpan={5} className="px-4 py-10 text-center text-gray-400">Nothing here.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'payments' && (
        <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
          <table className="w-full min-w-[700px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-3 py-3">Student paid</th>
                <th className="px-3 py-3">Student → tutor</th>
                <th className="px-3 py-3">Could land as</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data?.unmatchedPayments.map((p) => (
                <tr key={p.lineId}>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(p.paidAt)}</td>
                  <td className="px-3 py-2">{p.student} → {p.tutor} · {p.className || 'Class'}</td>
                  <td className="px-3 py-2">{p.amounts.map((a) => `${formatMoney(a.amount, a.currency)} (${a.label})`).join(' · ') || '—'}</td>
                </tr>
              ))}
              {data && data.unmatchedPayments.length === 0 && <tr><td colSpan={3} className="px-4 py-10 text-center text-gray-400">Every recent payment is matched.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {data && data.imports.length > 0 && (
        <p className="text-xs text-gray-500">
          Last import: {data.imports[0].filename} on {formatDateTime(data.imports[0].created_at)} ({data.imports[0].new_count} new of {data.imports[0].row_count}).
        </p>
      )}

      {matching && data && (
        <MatchModal
          deposit={matching}
          payments={data.unmatchedPayments}
          onClose={() => setMatching(null)}
          onDone={async () => {
            setMatching(null);
            setNotice('Matched. The payment is now due 14 days from the day the deposit landed.');
            await load();
          }}
        />
      )}
      {unmatching && (
        <ConfirmDialog
          title="Unmatch deposit"
          confirmLabel="Unmatch"
          onClose={() => setUnmatching(null)}
          message={<p>Unmatch this deposit? The payment goes back to being due 14 days after the student paid (if none of it is in a payout yet).</p>}
          onConfirm={async () => {
            await financeFetch('/api/admin/finance/mercury/match', { method: 'POST', body: JSON.stringify({ txnId: unmatching.id, unmatch: true }) });
            setUnmatching(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

function MatchModal({ deposit, payments, onClose, onDone }: { deposit: Deposit; payments: Unmatched[]; onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = payments.filter((p) => !q || `${p.student} ${p.tutor} ${p.className ?? ''}`.toLowerCase().includes(q.toLowerCase())).slice(0, 50);
  return (
    <Modal title="Match deposit by hand" subtitle={`${formatMoney(deposit.amount, deposit.currency)} landed ${formatDate(deposit.posted_date)} · ${deposit.description ?? ''}`} onClose={onClose} busy={busy} wide>
      <div className="space-y-3 text-sm">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find the payment…" className="w-full rounded-lg border border-gray-300 px-3 py-2" />
        <ErrorBox>{error}</ErrorBox>
        <ul className="max-h-80 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200">
          {shown.map((p) => (
            <li key={p.lineId} className="flex items-center justify-between gap-3 px-3 py-2">
              <span>
                {formatDate(p.paidAt)} · {p.student} → {p.tutor} · {p.className || 'Class'}
                <span className="block text-xs text-gray-500">{p.amounts.map((a) => formatMoney(a.amount, a.currency)).join(' · ')}</span>
              </span>
              <button
                type="button"
                disabled={busy}
                className={btnSecondary}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    await financeFetch('/api/admin/finance/mercury/match', { method: 'POST', body: JSON.stringify({ txnId: deposit.id, lineId: p.lineId }) });
                    onDone();
                  } catch (e) {
                    setError((e as Error).message);
                    setBusy(false);
                  }
                }}
              >
                Match
              </button>
            </li>
          ))}
          {shown.length === 0 && <li className="px-3 py-6 text-center text-gray-400">No unmatched payments.</li>}
        </ul>
      </div>
    </Modal>
  );
}
