'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDate, formatDateTime, formatMoney, formatPercent, formatTtd } from '@/lib/finance/money';
import { paymentLineTone, subscriptionTone } from '@/lib/finance/status';
import ToneKey, { TONE_ROW, TonePill } from './ToneKey';
import { financeFetch } from './financeFetch';
import RefundModal from './RefundModal';

type Filter = 'all' | 'students' | 'team' | 'billing7';

type Row = {
  id: string;
  stripe_subscription_id: string;
  student_name: string;
  student_email: string | null;
  tutor_name: string;
  class_name: string | null;
  subscribed_at: string | null;
  last_billed_at: string | null;
  next_billing_at: string | null;
  current_period_end: string | null;
  student_pays_ttd: number;
  class_price_ttd: number;
  tutor_gets_ttd: number;
  commission_rate_percent: number;
  status: string;
  cancel_at_period_end: boolean;
  is_team_or_test: boolean;
  last_payment_refunded: 'full' | 'part' | null;
  last_payment_refunded_ttd: number;
};

type ListResponse = {
  rows: Row[];
  counts: Record<Filter, number>;
  lastSync: { created_at: string; actor_email: string | null } | null;
};

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'students', label: 'Students' },
  { key: 'team', label: 'Team and test accounts' },
  { key: 'billing7', label: 'Billing in 7 days' },
];

export default function SubscriptionsView() {
  const [filter, setFilter] = useState<Filter>('all');
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await financeFetch<ListResponse>(`/api/admin/finance/subscriptions?filter=${filter}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    load();
  }, [load]);

  async function sync() {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const { summary } = await financeFetch<any>('/api/admin/finance/sync', { method: 'POST' });
      const s = summary;
      setSyncMsg(
        `Synced. Subscriptions: ${s.subscriptions.upserted} updated, ${s.subscriptions.skippedIncomplete} incomplete/expired skipped. ` +
          `Paid invoices: ${s.invoices.created} new, ${s.invoices.alreadyThere} already recorded, ${s.invoices.skipped} skipped.` +
          (s.stripeRefunds?.recorded || s.stripeRefunds?.updated
            ? ` Refunds made in Stripe: ${s.stripeRefunds.recorded} new, ${s.stripeRefunds.updated} updated.`
            : '')
      );
      await load();
    } catch (e) {
      setSyncMsg(`Sync failed: ${(e as Error).message}`);
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-fin-navy">Active subscriptions</h2>
          <p className="text-sm text-gray-500">
            {data?.lastSync
              ? `Last synced ${formatDateTime(data.lastSync.created_at)} by ${data.lastSync.actor_email ?? 'unknown'}`
              : 'Not synced yet. The Stripe webhook also keeps this up to date.'}
          </p>
        </div>
        <button
          type="button"
          onClick={sync}
          disabled={syncing}
          className="inline-flex items-center gap-2 rounded-lg bg-fin-green px-4 py-2 text-sm font-semibold text-fin-navy hover:brightness-95 disabled:opacity-60"
        >
          <svg className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
            <path d="M4 4v6h6M20 20v-6h-6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M20 10a8 8 0 0 0-14.9-3M4 14a8 8 0 0 0 14.9 3" strokeWidth="2" strokeLinecap="round" />
          </svg>
          {syncing ? 'Syncing…' : 'Sync with Stripe'}
        </button>
      </div>

      {syncMsg && (
        <div className={`rounded-lg px-4 py-2 text-sm ${syncMsg.startsWith('Sync failed') ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-800'}`}>
          {syncMsg}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={`rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
                filter === f.key ? 'bg-fin-navy text-white' : 'bg-white text-gray-700 ring-1 ring-gray-200 hover:bg-gray-50'
              }`}
            >
              {f.label}
              {data && <span className="ml-1.5 opacity-70">{data.counts[f.key] || '—'}</span>}
            </button>
          ))}
        </div>
        <ToneKey
          tones={['red', 'amber', 'blue', 'grey']}
          labels={{ red: 'Last payment refunded, or payment overdue', amber: 'Bills within 7 days', blue: 'Active', grey: 'Ending' }}
        />
      </div>

      {error && <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
        <table className="min-w-[1000px] w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-3">Student</th>
              <th className="px-4 py-3">Tutor name</th>
              <th className="px-4 py-3">Class</th>
              <th className="px-4 py-3">Subscribed</th>
              <th className="px-4 py-3">Last billed</th>
              <th className="px-4 py-3">Next billing</th>
              <th className="px-4 py-3 text-right">Student pays</th>
              <th className="px-4 py-3 text-right">Tutor gets</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {loading && !data && (
              <tr><td colSpan={9} className="px-4 py-10 text-center text-gray-400">Loading…</td></tr>
            )}
            {data && data.rows.length === 0 && (
              <tr><td colSpan={9} className="px-4 py-10 text-center text-gray-400">No active subscriptions here. Try “Sync with Stripe”.</td></tr>
            )}
            {data?.rows.map((r) => {
              const t = subscriptionTone(r);
              return (
                <tr
                  key={r.id}
                  onClick={() => setOpenId(r.id)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setOpenId(r.id)}
                  tabIndex={0}
                  className={`cursor-pointer hover:brightness-[0.97] focus:outline-none focus:ring-2 focus:ring-inset focus:ring-fin-green ${TONE_ROW[t.tone]}`}
                >
                  <td className="px-4 py-3">
                    <div className="font-medium text-gray-900">{r.student_name}</div>
                    {r.is_team_or_test && <div className="text-xs text-gray-500">Team / test</div>}
                    {r.last_payment_refunded && (
                      <div className="text-xs font-semibold text-red-700">
                        Last payment {r.last_payment_refunded === 'full' ? 'refunded' : 'part refunded'} ({formatTtd(r.last_payment_refunded_ttd)})
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-800">{r.tutor_name}</td>
                  <td className="px-4 py-3 text-gray-800">{r.class_name || '—'}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{formatDate(r.subscribed_at)}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{formatDate(r.last_billed_at)}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{formatDate(r.next_billing_at)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{formatTtd(r.student_pays_ttd)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatTtd(r.tutor_gets_ttd)}
                    <div className="text-[11px] text-gray-500">
                      {r.commission_rate_percent ? `after ${formatPercent(r.commission_rate_percent)}` : 'no commission'}
                    </div>
                  </td>
                  <td className="px-4 py-3"><TonePill tone={t.tone} label={t.label} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {openId && (
        <SubscriptionDrawer
          id={openId}
          onClose={() => setOpenId(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------

type Detail = {
  subscription: any;
  lines: any[];
  activity: any[];
};

function SubscriptionDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [mode, setMode] = useState<'period_end' | 'now'>('period_end');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [refunding, setRefunding] = useState<any | null>(null);

  const load = useCallback(async () => {
    try {
      setD(await financeFetch<Detail>(`/api/admin/finance/subscriptions/${id}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      await financeFetch(`/api/admin/finance/subscriptions/${id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ mode }),
      });
      setConfirming(false);
      setNotice(mode === 'now' ? 'Cancelled in Stripe now.' : 'Set to cancel at the end of the current period.');
      await Promise.all([load(), onChanged()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const s = d?.subscription;
  const alreadyEnding = s && (s.status === 'canceled' || s.cancel_at_period_end);
  // Student money is TTD (Stripe invoices); what the tutor is owed is in each
  // line's own currency and kept apart.
  const totals = (d?.lines ?? []).reduce(
    (acc, l) => {
      acc.paid += Number(l.student_paid_ttd ?? 0);
      if (l.owed_amount != null) acc.owed[l.currency === 'USD' ? 'USD' : 'TTD'] += Number(l.owed_amount);
      return acc;
    },
    { paid: 0, owed: { TTD: 0, USD: 0 } }
  );
  const owedText =
    [totals.owed.TTD ? formatMoney(totals.owed.TTD, 'TTD') : null, totals.owed.USD ? formatMoney(totals.owed.USD, 'USD') : null]
      .filter(Boolean)
      .join(' · ') || '—';

  return (
    <div className="fixed inset-0 z-[200] flex justify-end bg-black/40" onClick={() => !busy && onClose()}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Subscription payment history"
        className="h-full w-full max-w-3xl overflow-y-auto bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 bg-fin-navy px-5 py-4 text-white">
          <div>
            <h3 className="text-lg font-semibold">{s ? s.student_name : 'Loading…'}</h3>
            {s && (
              <p className="text-sm text-white/70">
                {s.class_name || 'Class'} with {s.tutor_name} · <span className="font-mono text-xs">{s.stripe_subscription_id}</span>
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 hover:bg-white/10" aria-label="Close">
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
        </div>

        <div className="space-y-5 p-5">
          {error && <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
          {notice && <div className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}

          {s && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Status" value={s.cancel_at_period_end ? `${s.status} (ending)` : s.status} />
              <Stat label="Next billing" value={s.cancel_at_period_end ? '—' : formatDate(s.current_period_end)} />
              <Stat label="Student paid (total)" value={formatTtd(totals.paid)} />
              <Stat label="Owed to tutor (total)" value={owedText} />
            </div>
          )}

          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-semibold text-fin-navy">Payment history</h4>
              <ToneKey />
            </div>
            <div className="overflow-x-auto rounded-xl border border-gray-200">
              <table className="w-full min-w-[620px] text-sm">
                <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                  <tr>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2 text-right">Amount paid</th>
                    <th className="px-3 py-2 text-right">Owed to tutor</th>
                    <th className="px-3 py-2">Due</th>
                    <th className="px-3 py-2">Payout status</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {d && d.lines.length === 0 && (
                    <tr><td colSpan={6} className="px-3 py-6 text-center text-gray-400">No paid invoices yet.</td></tr>
                  )}
                  {d?.lines.map((l) => {
                    const t = paymentLineTone(l);
                    return (
                      <tr key={l.id} className={TONE_ROW[t.tone]}>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {formatDate(l.paid_at)}
                          <div className="font-mono text-[11px] text-gray-500">{l.stripe_invoice_id}</div>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {formatTtd(l.student_paid_ttd)}
                          {Number(l.refunded_ttd) > 0 && (
                            <div className="text-[11px] text-red-700">refunded {formatTtd(l.refunded_ttd)}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {l.owed_amount == null ? (
                            <span className="text-red-700">{l.currency} amount missing</span>
                          ) : (
                            formatMoney(l.owed_amount, l.currency)
                          )}
                          <div className="text-[11px] text-gray-500">
                            {formatTtd(l.class_price_ttd)} − {formatPercent(l.commission_rate_percent)}
                            {l.class_price_source === 'amount_paid' && ' · price metadata missing'}
                          </div>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">{formatDate(l.due_date)}</td>
                        <td className="px-3 py-2">
                          <TonePill tone={t.tone} label={t.label} />
                        </td>
                        <td className="px-3 py-2 text-right">
                          {Number(l.refunded_ttd) < Number(l.student_paid_ttd) && (
                            <button type="button" onClick={() => setRefunding(l)} className="text-sm font-medium text-red-700 underline underline-offset-2">
                              Refund
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {s && (
            <div className="rounded-xl border border-gray-200 p-4">
              <h4 className="font-semibold text-fin-navy">Cancel subscription</h4>
              {alreadyEnding ? (
                <p className="mt-1 text-sm text-gray-500">
                  {s.status === 'canceled' ? 'Already cancelled.' : 'Already set to cancel at the end of the current period.'}
                </p>
              ) : !confirming ? (
                <button
                  type="button"
                  onClick={() => setConfirming(true)}
                  className="mt-2 rounded-lg border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50"
                >
                  Cancel subscription…
                </button>
              ) : (
                <div className="mt-3 space-y-3">
                  <fieldset className="space-y-2">
                    <legend className="text-sm text-gray-700">When should it end?</legend>
                    <label className="flex items-start gap-2 text-sm">
                      <input type="radio" name="mode" checked={mode === 'period_end'} onChange={() => setMode('period_end')} className="mt-0.5" />
                      <span>
                        <strong>At the end of the current period</strong>
                        <span className="block text-gray-500">
                          No more charges. The student keeps access until {formatDate(s.current_period_end)}.
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2 text-sm">
                      <input type="radio" name="mode" checked={mode === 'now'} onChange={() => setMode('now')} className="mt-0.5" />
                      <span>
                        <strong>Now</strong>
                        <span className="block text-gray-500">Ends immediately. No refund is made.</span>
                      </span>
                    </label>
                  </fieldset>
                  <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    Are you sure? This cancels <strong>{s.student_name}</strong>’s subscription to{' '}
                    <strong>{s.class_name || 'this class'}</strong> in Stripe (test mode)
                    {mode === 'now' ? ' immediately.' : ' at the end of the current period.'}
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={cancel}
                      disabled={busy}
                      className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                    >
                      {busy ? 'Cancelling…' : 'Yes, cancel it'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirming(false)}
                      disabled={busy}
                      className="rounded-lg px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-100"
                    >
                      Keep it
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {d && d.activity.length > 0 && (
            <div>
              <h4 className="mb-2 font-semibold text-fin-navy">Changes</h4>
              <ul className="space-y-1 text-sm text-gray-700">
                {d.activity.map((a) => (
                  <li key={a.id}>
                    {formatDateTime(a.created_at)} · {a.actor_email ?? 'system'} ·{' '}
                    {a.action === 'subscription.cancel'
                      ? a.after?.mode === 'now'
                        ? 'Cancelled now'
                        : 'Set to cancel at period end'
                      : a.action}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </aside>
      {refunding && s && (
        <div onClick={(e) => e.stopPropagation()}>
          <RefundModal
            invoice={{
              stripe_invoice_id: refunding.stripe_invoice_id,
              paid_at: refunding.paid_at,
              student_paid_ttd: Number(refunding.student_paid_ttd),
            }}
            studentName={s.student_name}
            onClose={() => setRefunding(null)}
            onDone={async (msg) => {
              setRefunding(null);
              setNotice(msg);
              await Promise.all([load(), onChanged()]);
            }}
          />
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-gray-50 px-3 py-2">
      <div className="text-[11px] font-medium uppercase tracking-wide text-gray-500">{label}</div>
      <div className="mt-0.5 font-semibold capitalize text-gray-900">{value}</div>
    </div>
  );
}
