'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { type Currency, formatCount, formatDate, formatDateTime, formatMoney } from '@/lib/finance/money';
import { financeFetch } from './financeFetch';
import { ErrorBox, Modal, NoticeBox, btnPrimary, btnSecondary, inputCls } from './Modal';
import { TONE_ROW, TonePill } from './ToneKey';
import TutorPicker, { type PickedTutor } from './TutorPicker';
import type { Tone } from '@/lib/finance/status';

type Row = {
  key: string;
  source: 'stripe_invoice' | 'manual' | 'one_on_one' | 'lesson';
  date: string | null;
  studentId: string | null;
  studentName: string;
  tutorId: string | null;
  tutorName: string;
  className: string | null;
  amount: number;
  currency: Currency;
  method: string;
  status: 'paid' | 'failed' | 'pending' | 'refunded' | 'part_refunded' | 'void';
  refunded: number;
  credits: number;
  discount: number;
  lineId: string | null;
  tutorCurrency: Currency | null;
  tutorOwed: number | null;
  tutorPay: string;
  stripeInvoiceId: string | null;
  stripeUrl: string | null;
  isTeamOrTest: boolean;
};

type Totals = Record<Currency, { count: number; collected: number; refunded: number; credits: number; failed: number; pending: number }>;

const STATUS: Record<Row['status'], { label: string; tone: Tone }> = {
  paid: { label: 'Paid', tone: 'green' },
  failed: { label: 'Failed', tone: 'red' },
  pending: { label: 'Pending', tone: 'amber' },
  refunded: { label: 'Refunded', tone: 'grey' },
  part_refunded: { label: 'Part refunded', tone: 'blue' },
  void: { label: 'Void', tone: 'grey' },
};

const TUTOR_PAY: Record<string, { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'blue' },
  part_paid: { label: 'Part paid', tone: 'amber' },
  in_prepared_payout: { label: 'In a prepared payout', tone: 'amber' },
  sent: { label: 'Sent', tone: 'green' },
  cancelled: { label: 'Cancelled', tone: 'grey' },
  amount_missing: { label: 'Amount missing', tone: 'red' },
  old_system: { label: 'Old 1:1 system', tone: 'grey' },
  none: { label: '—', tone: 'grey' },
};

const SOURCE: Record<Row['source'], string> = {
  stripe_invoice: 'Stripe invoice',
  manual: 'Recorded by hand',
  one_on_one: '1:1 payment',
  lesson: 'Class payment (not Stripe)',
};

function todayTt() {
  return new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);
}
function daysAgo(n: number) {
  const d = new Date(`${todayTt()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

export default function PaymentsView() {
  const params = useSearchParams();
  const [from, setFrom] = useState(daysAgo(90));
  const [to, setTo] = useState(todayTt());
  const [student, setStudent] = useState<PickedTutor | null>(null);
  const [tutor, setTutor] = useState<PickedTutor | null>(null);
  const [cls, setCls] = useState('');
  const [status, setStatus] = useState('');
  const [method, setMethod] = useState('');
  const [currency, setCurrency] = useState('');
  const [hideTest, setHideTest] = useState(true);
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<{ rows: Row[]; totals: Totals; truncated: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [detailKey, setDetailKey] = useState<string | null>(params.get('line') ? `line:${params.get('line')}` : null);
  const [recording, setRecording] = useState(false);

  useEffect(() => {
    const h = setTimeout(() => setSearch(q.trim()), 350);
    return () => clearTimeout(h);
  }, [q]);

  const query = useMemo(() => {
    const p = new URLSearchParams({ from, to });
    if (student) p.set('student', student.id);
    if (tutor) p.set('tutor', tutor.id);
    if (cls.trim()) p.set('class', cls.trim());
    if (status) p.set('status', status);
    if (method) p.set('method', method);
    if (currency) p.set('currency', currency);
    if (hideTest) p.set('hideTest', '1');
    if (search) p.set('q', search);
    return p.toString();
  }, [from, to, student, tutor, cls, status, method, currency, hideTest, search]);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await financeFetch(`/api/admin/finance/payments?${query}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-fin-navy">Student payments</h2>
          <p className="text-sm text-gray-500">Every payment a student has made, newest first: Stripe invoices, payments recorded by hand, 1:1 and class payments.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setRecording(true)} className={btnSecondary}>Record a student payment</button>
          <a href={`/api/admin/finance/payments?${query}&format=csv`} className={btnPrimary}>CSV of this list</a>
        </div>
      </div>

      <NoticeBox onClose={() => setNotice(null)}>{notice}</NoticeBox>
      <ErrorBox>{error}</ErrorBox>

      {/* Totals — per currency, never added together */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {(['TTD', 'USD'] as Currency[]).map((c) => {
          const t = data?.totals[c];
          return (
            <div key={c} className="rounded-2xl border border-gray-200 bg-white px-4 py-3">
              <div className="text-xs font-medium uppercase tracking-wide text-gray-500">{c} · {formatCount(t?.count)} payment{t?.count === 1 ? '' : 's'}</div>
              <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
                <div><dt className="text-gray-500">Collected</dt><dd className="font-semibold tabular-nums text-fin-navy">{formatMoney(t?.collected, c)}</dd></div>
                <div><dt className="text-gray-500">Refunded</dt><dd className="tabular-nums">{formatMoney(t?.refunded, c)}</dd></div>
                <div><dt className="text-gray-500">Paid with credits</dt><dd className="tabular-nums">{formatMoney(t?.credits, c)}</dd></div>
                <div><dt className="text-gray-500">Failed</dt><dd className="tabular-nums">{formatMoney(t?.failed, c)}</dd></div>
                <div><dt className="text-gray-500">Pending</dt><dd className="tabular-nums">{formatMoney(t?.pending, c)}</dd></div>
              </dl>
            </div>
          );
        })}
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-gray-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block text-sm">
          <span className="text-gray-600">From</span>
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className={inputCls} />
        </label>
        <label className="block text-sm">
          <span className="text-gray-600">To</span>
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className={inputCls} />
        </label>
        <div className="text-sm">
          <span className="text-gray-600">Student</span>
          {student ? (
            <div className="mt-1 flex items-center justify-between rounded-lg border border-gray-300 px-3 py-2">
              <span className="truncate">{student.name}</span>
              <button type="button" onClick={() => setStudent(null)} className="text-xs underline">Clear</button>
            </div>
          ) : (
            <TutorPicker who="students" onPick={setStudent} placeholder="Any student" className="relative mt-1 w-full" />
          )}
        </div>
        <div className="text-sm">
          <span className="text-gray-600">Tutor</span>
          {tutor ? (
            <div className="mt-1 flex items-center justify-between rounded-lg border border-gray-300 px-3 py-2">
              <span className="truncate">{tutor.name}</span>
              <button type="button" onClick={() => setTutor(null)} className="text-xs underline">Clear</button>
            </div>
          ) : (
            <TutorPicker onPick={setTutor} placeholder="Any tutor" className="relative mt-1 w-full" />
          )}
        </div>
        <label className="block text-sm">
          <span className="text-gray-600">Class</span>
          <input type="text" value={cls} onChange={(e) => setCls(e.target.value)} placeholder="Any class" className={inputCls} />
        </label>
        <label className="block text-sm">
          <span className="text-gray-600">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={inputCls}>
            <option value="">Any status</option>
            {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="text-gray-600">Method</span>
          <select value={method} onChange={(e) => setMethod(e.target.value)} className={inputCls}>
            <option value="">Any method</option>
            <option value="card">Card</option>
            <option value="credits">Credits</option>
            <option value="coupon">Coupon</option>
            <option value="bank transfer">Bank transfer</option>
            <option value="cash">Cash</option>
          </select>
        </label>
        <label className="block text-sm">
          <span className="text-gray-600">Currency</span>
          <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={inputCls}>
            <option value="">TTD and USD</option>
            <option value="TTD">TTD</option>
            <option value="USD">USD</option>
          </select>
        </label>
        <label className="block text-sm sm:col-span-2 lg:col-span-3">
          <span className="text-gray-600">Search</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Student, tutor, class or Stripe invoice id" className={inputCls} />
        </label>
        <label className="flex items-end gap-2 pb-2 text-sm">
          <input type="checkbox" checked={hideTest} onChange={(e) => setHideTest(e.target.checked)} className="h-4 w-4 accent-fin-green" />
          Hide team and test accounts
        </label>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-3 py-3">Date</th>
              <th className="px-3 py-3">Student</th>
              <th className="px-3 py-3">Tutor</th>
              <th className="px-3 py-3">Class</th>
              <th className="px-3 py-3 text-right">Amount</th>
              <th className="px-3 py-3">Method</th>
              <th className="px-3 py-3">Status</th>
              <th className="px-3 py-3 text-right">Refunded</th>
              <th className="px-3 py-3">Tutor’s line</th>
              <th className="px-3 py-3">Payout</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {!data && <tr><td colSpan={10} className="px-4 py-10 text-center text-gray-400">Loading…</td></tr>}
            {data && data.rows.length === 0 && <tr><td colSpan={10} className="px-4 py-10 text-center text-gray-400">No payments match.</td></tr>}
            {data?.rows.map((r) => {
              const st = STATUS[r.status];
              const tp = TUTOR_PAY[r.tutorPay] ?? TUTOR_PAY.none;
              return (
                <tr
                  key={r.key}
                  tabIndex={0}
                  onClick={() => setDetailKey(r.key)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setDetailKey(r.key)}
                  className={`cursor-pointer hover:brightness-[0.97] focus:outline-none focus:ring-2 focus:ring-inset focus:ring-fin-green ${TONE_ROW[st.tone]}`}
                >
                  <td className="px-3 py-2 whitespace-nowrap">
                    {formatDate(r.date)}
                    <div className="text-[11px] text-gray-500">{SOURCE[r.source]}</div>
                  </td>
                  <td className="px-3 py-2">
                    {r.studentName}
                    {r.isTeamOrTest && <div className="text-[11px] text-gray-500">Team / test</div>}
                  </td>
                  <td className="px-3 py-2">{r.tutorName}</td>
                  <td className="px-3 py-2">{r.className || '—'}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">
                    {formatMoney(r.amount, r.currency)}
                    {r.credits > 0 && <div className="text-[11px] font-normal text-gray-500">+ {formatMoney(r.credits, r.currency)} credits</div>}
                  </td>
                  <td className="px-3 py-2">{r.method}</td>
                  <td className="px-3 py-2"><TonePill tone={st.tone} label={st.label} /></td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMoney(r.refunded, r.currency)}</td>
                  <td className="px-3 py-2 tabular-nums">
                    {r.tutorPay === 'amount_missing' ? <span className="text-red-700">{r.tutorCurrency} missing</span> : r.tutorCurrency ? formatMoney(r.tutorOwed, r.tutorCurrency) : '—'}
                  </td>
                  <td className="px-3 py-2"><TonePill tone={tp.tone} label={tp.label} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {data?.truncated && <p className="text-xs text-gray-500">Showing the newest 2,000. Narrow the dates or download the CSV for everything.</p>}

      {detailKey && <PaymentDetail paymentKey={detailKey} onClose={() => setDetailKey(null)} />}
      {recording && (
        <RecordPaymentModal
          onClose={() => setRecording(false)}
          onDone={async (msg) => {
            setRecording(false);
            setNotice(msg);
            await load();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------

function PaymentDetail({ paymentKey, onClose }: { paymentKey: string; onClose: () => void }) {
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    financeFetch(`/api/admin/finance/payments/detail?key=${encodeURIComponent(paymentKey)}`)
      .then(setD)
      .catch((e) => setError((e as Error).message));
  }, [paymentKey]);

  const l = d?.line;
  return (
    <Modal title={d ? `${d.studentName ?? 'Student'} → ${d.tutorName ?? 'Tutor'}` : 'Payment'} subtitle={paymentKey} onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        <ErrorBox>{error}</ErrorBox>
        {!d && !error && <p className="text-gray-400">Loading…</p>}
        {d?.invoice && (
          <section>
            <h4 className="font-semibold text-fin-navy">Stripe invoice</h4>
            <p>
              {d.invoice.stripe_invoice_id} · {d.invoice.stripe_status}
              {d.invoice.payment_failed ? ' (payment failed)' : ''} · paid {formatMoney(d.invoice.amount_paid, d.invoice.currency)} of{' '}
              {formatMoney(d.invoice.amount_due, d.invoice.currency)}
              {Number(d.invoice.credits_total) > 0 && ` · credits ${formatMoney(d.invoice.credits_total, 'TTD')}`}
              {Number(d.invoice.discount_total) > 0 && ` · coupon ${formatMoney(d.invoice.discount_total, 'TTD')}`}
            </p>
            <div className="mt-1 flex flex-wrap gap-3">
              <a href={d.invoice.dashboardUrl} target="_blank" rel="noreferrer" className="font-semibold text-fin-navy underline">Open in Stripe (test)</a>
              {d.invoice.hosted_invoice_url && (
                <a href={d.invoice.hosted_invoice_url} target="_blank" rel="noreferrer" className="text-fin-navy underline">Student’s invoice page</a>
              )}
            </div>
          </section>
        )}
        {d?.manual && (
          <section>
            <h4 className="font-semibold text-fin-navy">Recorded by hand</h4>
            <p>
              {formatMoney(d.manual.amount, d.manual.currency)} received {formatDate(d.manual.received_on)} by {d.manual.method.replace('_', ' ')}
              {d.manual.note ? ` · ${d.manual.note}` : ''}
            </p>
          </section>
        )}
        {d?.legacy && (
          <section>
            <h4 className="font-semibold text-fin-navy">{d.legacy.table === 'payments' ? '1:1 payment' : 'Class payment'}</h4>
            <p>{d.legacy.note}</p>
            <p className="text-gray-500">Status {String(d.legacy.status)} · {formatMoney(d.legacy.amount_ttd, 'TTD')}</p>
          </section>
        )}
        {l && (
          <section>
            <h4 className="font-semibold text-fin-navy">Tutor’s line</h4>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
              <div><dt className="text-gray-500">Owed ({l.currency})</dt><dd>{l.owed_amount == null ? <span className="text-red-700">Amount missing</span> : formatMoney(l.owed_amount, l.currency)}</dd></div>
              <div><dt className="text-gray-500">Class price</dt><dd>{formatMoney(l.class_price_ttd, 'TTD')}{l.class_price_usd != null ? ` · ${formatMoney(l.class_price_usd, 'USD')}` : ''}</dd></div>
              <div><dt className="text-gray-500">Commission</dt><dd>{l.commission_rate_percent ? `${Number(l.commission_rate_percent)}%` : '—'}</dd></div>
              <div><dt className="text-gray-500">Due</dt><dd>{formatDate(l.due_date)}{l.landed_on ? ` (landed ${formatDate(l.landed_on)})` : ''}</dd></div>
              <div><dt className="text-gray-500">Payout</dt><dd>{l.tutorPay}</dd></div>
              <div><dt className="text-gray-500">Settled in USD by Stripe</dt><dd>{formatMoney(l.student_paid_usd, 'USD')}</dd></div>
            </dl>
          </section>
        )}
        {d?.allocations?.length > 0 && (
          <section>
            <h4 className="font-semibold text-fin-navy">Payouts</h4>
            <ul className="space-y-0.5">
              {d.allocations.map((a: any) => (
                <li key={a.payout_id}>
                  {formatMoney(a.amount, a.payout?.currency ?? 'TTD')} in a {a.payout?.status} payout ({a.payout?.kind}) of {formatMoney(a.payout?.amount, a.payout?.currency ?? 'TTD')}
                  {a.payout?.paid_on ? `, paid ${formatDate(a.payout.paid_on)}` : ''}
                </li>
              ))}
            </ul>
          </section>
        )}
        {d?.refunds?.length > 0 && (
          <section>
            <h4 className="font-semibold text-fin-navy">Refunds</h4>
            <ul className="space-y-0.5">
              {d.refunds.map((r: any) => (
                <li key={r.id}>
                  {formatDateTime(r.created_at)} · {formatMoney(r.amount_ttd, 'TTD')} · {r.status} · {r.reason} · by {r.actor_email ?? '—'}
                </li>
              ))}
            </ul>
          </section>
        )}
        {d?.deposit && (
          <section>
            <h4 className="font-semibold text-fin-navy">Mercury deposit</h4>
            <p>
              {formatMoney(d.deposit.amount, d.deposit.currency)} landed {formatDate(d.deposit.posted_date)} · {d.deposit.description} ({d.deposit.match_type} match)
            </p>
          </section>
        )}
        {d?.activity?.length > 0 && (
          <section>
            <h4 className="font-semibold text-fin-navy">Changes</h4>
            <ul className="space-y-0.5 text-gray-700">
              {d.activity.map((a: any) => (
                <li key={a.id}>{formatDateTime(a.created_at)} · {a.actor_email ?? 'system'} · {a.after?.what ?? a.action}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  );
}

function RecordPaymentModal({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [student, setStudent] = useState<PickedTutor | null>(null);
  const [tutor, setTutor] = useState<PickedTutor | null>(null);
  const [className, setClassName] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<Currency>('TTD');
  const [receivedOn, setReceivedOn] = useState(todayTt());
  const [method, setMethod] = useState('bank_transfer');
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = Number(amount);
  const valid = student && tutor && Number.isFinite(n) && n > 0 && receivedOn;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await financeFetch<any>('/api/admin/finance/payments', {
        method: 'POST',
        body: JSON.stringify({ studentId: student!.id, tutorId: tutor!.id, className, amount: n, currency, receivedOn, method, note }),
      });
      onDone(
        `Recorded ${formatMoney(n, currency)} from ${student!.name}. ${tutor!.name}’s line is due 14 days from ${formatDate(receivedOn)}.` +
          (r.amountMissing ? ` ${tutor!.name} is paid in ${r.tutorCurrency}, so the amount in ${r.tutorCurrency} is missing: fix it from Exceptions.` : '')
      );
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <Modal title="Record a student payment" subtitle="Money that arrived by bank transfer or cash. It creates the tutor’s line like a Stripe invoice does." onClose={onClose} busy={busy}>
      <div className="space-y-3">
        <div className="text-sm">
          <span className="font-medium text-gray-700">Student</span>
          {student ? (
            <div className="mt-1 flex justify-between rounded-lg bg-gray-50 px-3 py-2"><span>{student.name}</span><button type="button" onClick={() => setStudent(null)} className="text-xs underline">Change</button></div>
          ) : (
            <TutorPicker who="students" onPick={setStudent} placeholder="Find the student…" className="relative mt-1 w-full" />
          )}
        </div>
        <div className="text-sm">
          <span className="font-medium text-gray-700">Tutor</span>
          {tutor ? (
            <div className="mt-1 flex justify-between rounded-lg bg-gray-50 px-3 py-2"><span>{tutor.name}</span><button type="button" onClick={() => setTutor(null)} className="text-xs underline">Change</button></div>
          ) : (
            <TutorPicker onPick={setTutor} placeholder="Find the tutor…" className="relative mt-1 w-full" />
          )}
        </div>
        <label className="block text-sm">
          <span className="font-medium text-gray-700">Class</span>
          <input type="text" maxLength={120} value={className} onChange={(e) => setClassName(e.target.value)} className={inputCls} placeholder="e.g. CSEC Maths" />
        </label>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="block text-sm sm:col-span-2">
            <span className="font-medium text-gray-700">Amount</span>
            <input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
          </label>
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Currency</span>
            <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)} className={inputCls}>
              <option value="TTD">TTD</option>
              <option value="USD">USD</option>
            </select>
          </label>
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Method</span>
            <select value={method} onChange={(e) => setMethod(e.target.value)} className={inputCls}>
              <option value="bank_transfer">Bank transfer</option>
              <option value="cash">Cash</option>
              <option value="other">Other</option>
            </select>
          </label>
        </div>
        <label className="block text-sm">
          <span className="font-medium text-gray-700">Date received</span>
          <input type="date" max={todayTt()} value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} className={inputCls} />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-gray-700">Note</span>
          <input type="text" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
        </label>
        <ErrorBox>{error}</ErrorBox>
        {confirming ? (
          <div className="space-y-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            <p>Record {formatMoney(n, currency)} from {student?.name} for {tutor?.name}, received {formatDate(receivedOn)}?</p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={btnSecondary}>Back</button>
              <button type="button" onClick={save} disabled={busy} className={btnPrimary}>{busy ? 'Saving…' : 'Yes, record it'}</button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={onClose} className={btnSecondary}>Cancel</button>
            <button type="button" disabled={!valid} onClick={() => setConfirming(true)} className={btnPrimary}>Record payment…</button>
          </div>
        )}
      </div>
    </Modal>
  );
}
