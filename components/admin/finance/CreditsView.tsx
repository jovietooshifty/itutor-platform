'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { formatDate, formatTtd } from '@/lib/finance/money';
import { financeFetch } from './financeFetch';
import { ErrorBox, inputCls } from './Modal';

function todayTt() {
  return new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);
}
function daysAgo(n: number) {
  const d = new Date(`${todayTt()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

function Table({ title, sub, head, rows, empty }: { title: string; sub?: string; head: string[]; rows: (string | number)[][]; empty: string }) {
  return (
    <section className="rounded-2xl border border-gray-200 bg-white">
      <header className="border-b border-gray-100 px-5 py-3">
        <h3 className="font-semibold text-fin-navy">{title}</h3>
        {sub && <p className="text-xs text-gray-500">{sub}</p>}
      </header>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
            <tr>{head.map((h) => <th key={h} className="px-4 py-2">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.length === 0 && <tr><td colSpan={head.length} className="px-4 py-6 text-center text-gray-400">{empty}</td></tr>}
            {rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="px-4 py-2">{c}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function CreditsView() {
  const [from, setFrom] = useState(daysAgo(90));
  const [to, setTo] = useState(todayTt());
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setD(await financeFetch(`/api/admin/finance/credits?from=${from}&to=${to}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [from, to]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-fin-navy">Credits and codes</h2>
          <p className="text-sm text-gray-500">
            Who used credits and codes, and who funded them. Credits are always funded by iTutor and never taken from the tutor. The programme itself is run from{' '}
            <Link href="/admin/referrals" className="underline">Credits &amp; Referrals</Link> and <Link href="/admin/credit-codes" className="underline">Campaign Codes</Link>.
          </p>
        </div>
        <div className="flex gap-2">
          <label className="text-sm"><span className="text-gray-600">From</span><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className={inputCls} /></label>
          <label className="text-sm"><span className="text-gray-600">To</span><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className={inputCls} /></label>
        </div>
      </div>
      <ErrorBox>{error}</ErrorBox>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['Credits granted', d?.totals.granted],
          ['Credits spent on classes', d?.totals.spent],
          ['Codes redeemed', d?.totals.codesRedeemed],
          [`Other coupons (carried by ${d?.discountCarrier === 'tutor' ? 'tutors' : 'iTutor'})`, d?.discountCarrier === 'tutor' ? d?.totals.couponsTutor : d?.totals.couponsItutor],
        ].map(([label, v]) => (
          <div key={label as string} className="rounded-2xl border border-gray-200 bg-white px-4 py-3">
            <div className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</div>
            <div className="mt-1 text-lg font-semibold tabular-nums text-fin-navy">{formatTtd(v as number)}</div>
          </div>
        ))}
      </div>

      <Table
        title="Credits used on classes"
        sub="Funded by iTutor. The tutor is paid on the full class price."
        head={['Date', 'Student', 'Class', 'Tutor', 'Amount', 'Funded by']}
        rows={(d?.creditUse ?? []).map((r: any) => [formatDate(r.date), r.student, r.className ?? '—', r.tutor, formatTtd(r.amount), r.fundedBy])}
        empty="No credits used in these dates."
      />
      <Table
        title="Codes redeemed"
        head={['Date', 'Student', 'Campaign', 'Amount', 'Funded by']}
        rows={(d?.codeRedemptions ?? []).map((r: any) => [formatDate(r.date), r.student, r.campaign, `${formatTtd(r.amount)}${r.reversed ? ' (reversed)' : ''}`, r.fundedBy])}
        empty="No codes redeemed in these dates."
      />
      <Table
        title="Credits granted, expired and clawed back"
        head={['Date', 'Person', 'What', 'Source', 'Amount', 'Funded by']}
        rows={(d?.grants ?? []).map((r: any) => [formatDate(r.date), r.user, r.kind, r.source, formatTtd(r.amount), r.fundedBy])}
        empty="Nothing in these dates."
      />
      <Table
        title="Credits and coupons on Stripe invoices"
        sub="Who carries a non-credit coupon follows the payout rule, from the day it was set."
        head={['Date', 'Student', 'Tutor', 'Class', 'Credits', 'Coupon', 'Coupon carried by']}
        rows={(d?.invoiceDiscounts ?? []).map((r: any) => [formatDate(r.date), r.student, r.tutor, r.className ?? '—', formatTtd(r.credits), formatTtd(r.coupon), r.coupon ? r.couponCarriedBy : '—'])}
        empty="No discounted invoices in these dates."
      />
    </div>
  );
}
