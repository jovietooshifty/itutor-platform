'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDate, formatDateTime, formatPercent, formatTtd } from '@/lib/finance/money';
import { financeFetch } from './financeFetch';

type Proposal =
  | { kind: 'standard'; ratePercent: number; effectiveFrom: string }
  | { kind: 'tutor_rate'; tutorId: string; ratePercent: number | null; effectiveFrom: string }
  | { kind: 'exempt'; tutorId: string; exempt: boolean };

type TutorRow = {
  tutorId: string;
  name: string;
  email: string | null;
  exempt: boolean;
  onHold: boolean;
  rateNow: number;
  rateSource: 'exempt' | 'own' | 'standard' | 'none';
  ownRate: { ratePercent: number; effectiveFrom: string } | null;
  upcomingOwnRate: { ratePercent: number | null; effectiveFrom: string } | null;
  activeSubscriptions: number;
  monthlyClassPrices: number;
  monthlyPay: number;
  monthlyItutor: number;
};

type PageData = {
  today: string;
  standard: {
    ratePercent: number;
    effectiveFrom: string | null;
    upcoming: { ratePercent: number; effectiveFrom: string }[];
  };
  monthlyNow: { classPrices: number; tutors: number; itutor: number };
  earnings: { month: string; classPrices: number; tutorPay: number; itutor: number; lines: number }[];
  tutors: TutorRow[];
  history: {
    id: string;
    action: string;
    who: string;
    scope: string;
    before: any;
    after: any;
    createdAt: string;
  }[];
};

type PreviewData = {
  preview: {
    asOf: string;
    classPrices: number;
    now: { tutors: number; itutor: number };
    after: { tutors: number; itutor: number };
    tutors: {
      tutorId: string | null;
      name: string;
      classPrices: number;
      nowRate: number;
      newRate: number;
      nowPay: number;
      newPay: number;
      changed: boolean;
    }[];
  };
  affectedScheduledLines: number;
};

const SOURCE_LABEL: Record<TutorRow['rateSource'], string> = {
  exempt: 'Exempt',
  own: 'Own rate',
  standard: 'Standard',
  none: 'Not set',
};

function rateText(n: number | null | undefined) {
  if (n == null) return 'Standard';
  return n === 0 ? '0%' : formatPercent(n);
}

function monthLabel(ym: string) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function describeProposal(p: Proposal, tutorName?: string) {
  if (p.kind === 'standard') return `Standard commission → ${rateText(p.ratePercent)} from ${formatDate(p.effectiveFrom)}`;
  if (p.kind === 'tutor_rate') {
    return p.ratePercent == null
      ? `${tutorName ?? 'Tutor'} → back to the standard rate from ${formatDate(p.effectiveFrom)}`
      : `${tutorName ?? 'Tutor'} → own rate ${rateText(p.ratePercent)} from ${formatDate(p.effectiveFrom)}`;
  }
  return `${tutorName ?? 'Tutor'} → ${p.exempt ? 'Exempt (always 0%)' : 'not exempt'}`;
}

export default function CommissionView() {
  const [data, setData] = useState<PageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ proposal: Proposal; tutorName?: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [extraTutors, setExtraTutors] = useState<TutorRow[]>([]);

  const load = useCallback(async () => {
    try {
      setData(await financeFetch<PageData>('/api/admin/finance/commission'));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const tutors = data
    ? [...data.tutors, ...extraTutors.filter((x) => !data.tutors.some((t) => t.tutorId === x.tutorId))]
    : [];

  return (
    <div className="space-y-6">
      {error && <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      {notice && (
        <div className="flex items-start justify-between rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="ml-3 text-emerald-700" aria-label="Dismiss">×</button>
        </div>
      )}

      {/* Per month now */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label="Class prices per month" value={formatTtd(data?.monthlyNow.classPrices)} hint="Active subscriptions" />
        <StatCard label="Tutors get per month" value={formatTtd(data?.monthlyNow.tutors)} />
        <StatCard label="iTutor keeps per month" value={formatTtd(data?.monthlyNow.itutor)} accent />
      </div>

      {data && <StandardRateCard data={data} onPreview={(p) => setPending({ proposal: p })} />}

      {/* Earnings per month */}
      <section className="rounded-2xl border border-gray-200 bg-white">
        <header className="border-b border-gray-100 px-5 py-3">
          <h2 className="font-semibold text-fin-navy">iTutor earnings per month</h2>
          <p className="text-xs text-gray-500">From paid invoices, by the month the student paid. Last 12 months.</p>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-5 py-2">Month</th>
                <th className="px-5 py-2 text-right">Class prices</th>
                <th className="px-5 py-2 text-right">Tutor pay</th>
                <th className="px-5 py-2 text-right">iTutor keeps</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data && data.earnings.length === 0 && (
                <tr><td colSpan={4} className="px-5 py-6 text-center text-gray-400">No paid invoices yet.</td></tr>
              )}
              {data?.earnings.map((e) => (
                <tr key={e.month}>
                  <td className="px-5 py-2">{monthLabel(e.month)}</td>
                  <td className="px-5 py-2 text-right tabular-nums">{formatTtd(e.classPrices)}</td>
                  <td className="px-5 py-2 text-right tabular-nums">{formatTtd(e.tutorPay)}</td>
                  <td className="px-5 py-2 text-right font-semibold tabular-nums text-fin-navy">{formatTtd(e.itutor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Per tutor */}
      <section className="rounded-2xl border border-gray-200 bg-white">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-5 py-3">
          <div>
            <h2 className="font-semibold text-fin-navy">Per tutor</h2>
            <p className="text-xs text-gray-500">Rate in effect today and monthly pay from active subscriptions.</p>
          </div>
          <TutorSearch
            onPick={(t) =>
              setExtraTutors((xs) => [
                ...xs,
                {
                  tutorId: t.id,
                  name: t.name,
                  email: t.email,
                  exempt: false,
                  onHold: false,
                  rateNow: data?.standard.ratePercent ?? 0,
                  rateSource: data?.standard.ratePercent ? 'standard' : 'none',
                  ownRate: null,
                  upcomingOwnRate: null,
                  activeSubscriptions: 0,
                  monthlyClassPrices: 0,
                  monthlyPay: 0,
                  monthlyItutor: 0,
                },
              ])
            }
          />
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-5 py-2">Tutor</th>
                <th className="px-5 py-2">Exempt</th>
                <th className="px-5 py-2">Rate today</th>
                <th className="px-5 py-2">Own rate</th>
                <th className="px-5 py-2 text-right">Class prices / month</th>
                <th className="px-5 py-2 text-right">Tutor pay / month</th>
                <th className="px-5 py-2 text-right">iTutor keeps</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data && tutors.length === 0 && (
                <tr><td colSpan={7} className="px-5 py-6 text-center text-gray-400">No tutors with subscriptions yet. Use “Find a tutor” to set one up.</td></tr>
              )}
              {tutors.map((t) => (
                <TutorRowView
                  key={t.tutorId}
                  t={t}
                  today={data!.today}
                  onPreview={(p) => setPending({ proposal: p, tutorName: t.name })}
                />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* History */}
      <section className="rounded-2xl border border-gray-200 bg-white">
        <header className="border-b border-gray-100 px-5 py-3">
          <h2 className="font-semibold text-fin-navy">Rate change history</h2>
          <p className="text-xs text-gray-500">Every change. Money already paid out is never changed by a new rate.</p>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-5 py-2">Changed</th>
                <th className="px-5 py-2">Who</th>
                <th className="px-5 py-2">For</th>
                <th className="px-5 py-2">From</th>
                <th className="px-5 py-2">To</th>
                <th className="px-5 py-2">Start date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data && data.history.length === 0 && (
                <tr><td colSpan={6} className="px-5 py-6 text-center text-gray-400">No changes yet. Commission is 0% until a rate is set.</td></tr>
              )}
              {data?.history.map((h) => {
                const exemptChange = h.action === 'commission.exempt_on' || h.action === 'commission.exempt_off';
                return (
                  <tr key={h.id}>
                    <td className="px-5 py-2 whitespace-nowrap">{formatDateTime(h.createdAt)}</td>
                    <td className="px-5 py-2">{h.who}</td>
                    <td className="px-5 py-2">{h.scope}</td>
                    <td className="px-5 py-2">
                      {exemptChange ? (h.before?.commission_exempt ? 'Exempt' : 'Not exempt') : rateText(h.before?.rate_percent ?? 0)}
                    </td>
                    <td className="px-5 py-2 font-medium">
                      {exemptChange
                        ? h.after?.commission_exempt ? 'Exempt (0%)' : 'Not exempt'
                        : h.action === 'commission.tutor_rate_cleared'
                          ? 'Standard rate'
                          : rateText(h.after?.rate_percent)}
                    </td>
                    <td className="px-5 py-2 whitespace-nowrap">{exemptChange ? 'Immediately' : formatDate(h.after?.effective_from)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {pending && (
        <PreviewModal
          proposal={pending.proposal}
          title={describeProposal(pending.proposal, pending.tutorName)}
          onClose={() => setPending(null)}
          onSaved={async (recalculated) => {
            setPending(null);
            setNotice(
              `Saved. ${recalculated ? `${recalculated} unpaid line${recalculated === 1 ? '' : 's'} recalculated.` : 'No unpaid lines needed recalculating.'} Paid-out money is unchanged.`
            );
            await load();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------

function StatCard({ label, value, hint, accent }: { label: string; value: string; hint?: string; accent?: boolean }) {
  return (
    <div className={`rounded-2xl px-5 py-4 ${accent ? 'bg-fin-navy text-white' : 'border border-gray-200 bg-white'}`}>
      <div className={`text-xs font-medium uppercase tracking-wide ${accent ? 'text-white/60' : 'text-gray-500'}`}>{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${accent ? 'text-fin-green' : 'text-fin-navy'}`}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-gray-400">{hint}</div>}
    </div>
  );
}

function StandardRateCard({ data, onPreview }: { data: PageData; onPreview: (p: Proposal) => void }) {
  const [rate, setRate] = useState('');
  const [start, setStart] = useState(data.today);
  const [err, setErr] = useState<string | null>(null);

  function preview() {
    const n = Number(rate);
    if (rate.trim() === '' || !Number.isFinite(n) || n < 0 || n > 100) {
      setErr('Enter a percentage from 0 to 100');
      return;
    }
    if (!start) {
      setErr('Choose a start date');
      return;
    }
    setErr(null);
    onPreview({ kind: 'standard', ratePercent: Math.round(n * 100) / 100, effectiveFrom: start });
  }

  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div>
          <h2 className="font-semibold text-fin-navy">Standard commission</h2>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-semibold tabular-nums text-fin-navy">
              {data.standard.ratePercent ? formatPercent(data.standard.ratePercent) : '0%'}
            </span>
            <span className="text-sm text-gray-500">
              {data.standard.effectiveFrom ? `since ${formatDate(data.standard.effectiveFrom)}` : 'not set yet — 0% until you set one'}
            </span>
          </div>
          {data.standard.upcoming.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-sm text-gray-600">
              {data.standard.upcoming.map((u) => (
                <li key={`${u.effectiveFrom}-${u.ratePercent}`}>
                  Scheduled: <strong>{rateText(u.ratePercent)}</strong> from {formatDate(u.effectiveFrom)}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="text-xs font-medium text-gray-600">New rate %</span>
            <input
              type="number"
              min={0}
              max={100}
              step="0.01"
              inputMode="decimal"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              placeholder="e.g. 10"
              className="mt-1 block w-28 rounded-lg border border-gray-300 px-3 py-2 text-gray-900 focus:border-fin-green focus:outline-none focus:ring-2 focus:ring-fin-green/30"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-gray-600">Start date</span>
            <input
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className="mt-1 block rounded-lg border border-gray-300 px-3 py-2 text-gray-900 focus:border-fin-green focus:outline-none focus:ring-2 focus:ring-fin-green/30"
            />
          </label>
          <button
            type="button"
            onClick={preview}
            className="rounded-lg bg-fin-green px-4 py-2 text-sm font-semibold text-fin-navy hover:brightness-95"
          >
            Preview
          </button>
        </div>
      </div>
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
    </section>
  );
}

function TutorRowView({ t, today, onPreview }: { t: TutorRow; today: string; onPreview: (p: Proposal) => void }) {
  const [editing, setEditing] = useState(false);
  const [rate, setRate] = useState('');
  const [start, setStart] = useState(today);
  const [err, setErr] = useState<string | null>(null);

  function previewOwn() {
    const n = Number(rate);
    if (rate.trim() === '' || !Number.isFinite(n) || n < 0 || n > 100) {
      setErr('0 to 100');
      return;
    }
    setErr(null);
    onPreview({ kind: 'tutor_rate', tutorId: t.tutorId, ratePercent: Math.round(n * 100) / 100, effectiveFrom: start });
  }

  return (
    <tr className={t.exempt ? 'bg-emerald-50/40' : undefined}>
      <td className="px-5 py-2">
        <div className="font-medium text-gray-900">{t.name}</div>
        {t.email && <div className="text-xs text-gray-500">{t.email}</div>}
      </td>
      <td className="px-5 py-2">
        <label className="inline-flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            checked={t.exempt}
            onChange={(e) => onPreview({ kind: 'exempt', tutorId: t.tutorId, exempt: e.target.checked })}
            className="h-4 w-4 rounded border-gray-300 accent-fin-green"
            aria-label={`Exempt ${t.name} from commission`}
          />
          <span className="text-xs text-gray-600">{t.exempt ? 'Exempt' : ''}</span>
        </label>
      </td>
      <td className="px-5 py-2 whitespace-nowrap">
        <span className="font-medium tabular-nums">{t.rateNow ? formatPercent(t.rateNow) : '—'}</span>
        <span className="ml-1.5 text-xs text-gray-500">{SOURCE_LABEL[t.rateSource]}</span>
      </td>
      <td className="px-5 py-2">
        {!editing ? (
          <div className="space-y-1">
            <div className="text-sm">
              {t.ownRate ? (
                <>
                  <strong>{rateText(t.ownRate.ratePercent)}</strong>{' '}
                  <span className="text-gray-500">since {formatDate(t.ownRate.effectiveFrom)}</span>
                </>
              ) : (
                <span className="text-gray-400">—</span>
              )}
            </div>
            {t.upcomingOwnRate && (
              <div className="text-xs text-gray-500">
                Scheduled: {rateText(t.upcomingOwnRate.ratePercent)} from {formatDate(t.upcomingOwnRate.effectiveFrom)}
              </div>
            )}
            <div className="flex gap-3 text-xs">
              <button type="button" onClick={() => setEditing(true)} className="font-medium text-fin-navy underline underline-offset-2">
                Set own rate
              </button>
              {(t.ownRate || t.upcomingOwnRate?.ratePercent != null) && (
                <button
                  type="button"
                  onClick={() => onPreview({ kind: 'tutor_rate', tutorId: t.tutorId, ratePercent: null, effectiveFrom: today })}
                  className="text-gray-600 underline underline-offset-2"
                >
                  Use standard from today
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <input
              type="number"
              min={0}
              max={100}
              step="0.01"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              placeholder="%"
              aria-label="Own rate percent"
              className="w-20 rounded-lg border border-gray-300 px-2 py-1 text-sm"
            />
            <input
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              aria-label="Own rate start date"
              className="rounded-lg border border-gray-300 px-2 py-1 text-sm"
            />
            <button type="button" onClick={previewOwn} className="rounded-lg bg-fin-green px-2.5 py-1 text-xs font-semibold text-fin-navy">
              Preview
            </button>
            <button type="button" onClick={() => setEditing(false)} className="px-1 text-xs text-gray-600">
              Cancel
            </button>
            {err && <span className="text-xs text-red-600">{err}</span>}
          </div>
        )}
      </td>
      <td className="px-5 py-2 text-right tabular-nums">
        {formatTtd(t.monthlyClassPrices)}
        {t.activeSubscriptions > 0 && <div className="text-[11px] text-gray-500">{t.activeSubscriptions} active</div>}
      </td>
      <td className="px-5 py-2 text-right tabular-nums">{formatTtd(t.monthlyPay)}</td>
      <td className="px-5 py-2 text-right tabular-nums">{formatTtd(t.monthlyItutor)}</td>
    </tr>
  );
}

function TutorSearch({ onPick }: { onPick: (t: { id: string; name: string; email: string | null }) => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ id: string; name: string; email: string | null }[]>([]);

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    const h = setTimeout(async () => {
      try {
        const r = await financeFetch<{ tutors: any[] }>(`/api/admin/finance/tutors/search?q=${encodeURIComponent(q.trim())}`);
        setResults(r.tutors);
      } catch {
        setResults([]);
      }
    }, 250);
    return () => clearTimeout(h);
  }, [q]);

  return (
    <div className="relative w-full sm:w-72">
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Find a tutor…"
        aria-label="Find a tutor"
        className="w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:border-fin-green focus:outline-none focus:ring-2 focus:ring-fin-green/30"
      />
      {results.length > 0 && (
        <ul className="absolute right-0 z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg">
          {results.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => {
                  onPick(r);
                  setQ('');
                  setResults([]);
                }}
                className="block w-full px-3 py-2 text-left text-sm hover:bg-gray-50"
              >
                <div className="font-medium text-gray-900">{r.name}</div>
                {r.email && <div className="text-xs text-gray-500">{r.email}</div>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PreviewModal({
  proposal,
  title,
  onClose,
  onSaved,
}: {
  proposal: Proposal;
  title: string;
  onClose: () => void;
  onSaved: (recalculated: number) => void;
}) {
  const [p, setP] = useState<PreviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    financeFetch<PreviewData>('/api/admin/finance/commission/preview', {
      method: 'POST',
      body: JSON.stringify(proposal),
    })
      .then(setP)
      .catch((e) => setError((e as Error).message));
  }, [proposal]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const r = await financeFetch<{ recalculated: number }>('/api/admin/finance/commission', {
        method: 'POST',
        body: JSON.stringify(proposal),
      });
      onSaved(r.recalculated);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  const diff = (a: number, b: number) => {
    const d = Math.round((b - a) * 100) / 100;
    if (!d) return <span className="text-gray-400">no change</span>;
    return <span className={d > 0 ? 'text-emerald-700' : 'text-red-700'}>{d > 0 ? '+' : '−'}{formatTtd(Math.abs(d))}</span>;
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4" onClick={() => !saving && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Preview commission change"
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-fin-navy px-5 py-4 text-white">
          <div className="text-xs uppercase tracking-wide text-white/60">Preview — nothing saved yet</div>
          <h3 className="mt-0.5 font-semibold">{title}</h3>
        </div>
        <div className="space-y-4 p-5">
          {error && <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
          {!p && !error && <div className="py-8 text-center text-gray-400">Working it out…</div>}
          {p && (
            <>
              <p className="text-sm text-gray-600">
                Per month, from the class prices of active subscriptions ({formatTtd(p.preview.classPrices)}), for{' '}
                {formatDate(p.preview.asOf)}.
              </p>
              <table className="w-full text-sm">
                <thead className="text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                  <tr>
                    <th className="py-1" />
                    <th className="py-1 text-right">Now</th>
                    <th className="py-1 text-right">After</th>
                    <th className="py-1 text-right">Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  <tr>
                    <td className="py-2">Tutors get</td>
                    <td className="py-2 text-right tabular-nums">{formatTtd(p.preview.now.tutors)}</td>
                    <td className="py-2 text-right font-semibold tabular-nums">{formatTtd(p.preview.after.tutors)}</td>
                    <td className="py-2 text-right tabular-nums">{diff(p.preview.now.tutors, p.preview.after.tutors)}</td>
                  </tr>
                  <tr>
                    <td className="py-2">iTutor keeps</td>
                    <td className="py-2 text-right tabular-nums">{formatTtd(p.preview.now.itutor)}</td>
                    <td className="py-2 text-right font-semibold tabular-nums">{formatTtd(p.preview.after.itutor)}</td>
                    <td className="py-2 text-right tabular-nums">{diff(p.preview.now.itutor, p.preview.after.itutor)}</td>
                  </tr>
                </tbody>
              </table>

              {p.preview.tutors.some((t) => t.changed) ? (
                <div>
                  <h4 className="mb-1 text-sm font-semibold text-fin-navy">Tutors affected</h4>
                  <div className="max-h-56 overflow-y-auto rounded-lg border border-gray-200">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-gray-50 text-left text-xs text-gray-500">
                        <tr>
                          <th className="px-3 py-1.5">Tutor</th>
                          <th className="px-3 py-1.5">Rate</th>
                          <th className="px-3 py-1.5 text-right">Pay now</th>
                          <th className="px-3 py-1.5 text-right">Pay after</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {p.preview.tutors.filter((t) => t.changed).map((t) => (
                          <tr key={t.tutorId ?? 'none'}>
                            <td className="px-3 py-1.5">{t.name}</td>
                            <td className="px-3 py-1.5 whitespace-nowrap">{rateText(t.nowRate)} → <strong>{rateText(t.newRate)}</strong></td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{formatTtd(t.nowPay)}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{formatTtd(t.newPay)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600">
                  No tutor’s rate changes on {formatDate(p.preview.asOf)} (for example, exempt tutors and tutors on their own rate keep theirs).
                </p>
              )}

              <p className="text-xs text-gray-500">
                {p.affectedScheduledLines
                  ? `${p.affectedScheduledLines} payment line${p.affectedScheduledLines === 1 ? '' : 's'} not yet paid out will be recalculated with the rate in effect on the day the student paid. `
                  : ''}
                Money already in a payout batch or paid out is never changed.
              </p>
            </>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} disabled={saving} className="rounded-lg px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100">
              Back
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving || !p}
              className="rounded-lg bg-fin-green px-4 py-2 text-sm font-semibold text-fin-navy hover:brightness-95 disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save change'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
