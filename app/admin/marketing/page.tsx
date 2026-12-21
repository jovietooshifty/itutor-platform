'use client';

/**
 * /admin/marketing — the growth dashboard, and the marketing role's home.
 *
 * A general marketing dashboard (Dec 7 review): the true paid-join figures
 * (active, confirmed, pending, refunded) and signups, graphed over a range
 * picked like Google Finance (24h … Max), plus retention. Paid joins count
 * like subscriptions: the active line drops when someone stops paying.
 * The goal is secondary: a compact card at the bottom, editable here.
 *
 * Data: GET /api/admin/marketing/dashboard?range= (migrations 312, 313).
 */

import DateInput from '@/components/ui/DateInput';
import NumberInput from '@/components/ui/NumberInput';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import DashboardLayout from '@/components/DashboardLayout';
import AdminBreadcrumb from '@/components/admin/AdminBreadcrumb';
import { Card, Stat, fmtDate } from '@/components/admin/demand/DemandUi';
import RangeChart, { type RangePoint } from '@/components/admin/marketing/RangeChart';
import { useMarketingAdminGuard } from '@/lib/hooks/useMarketingAdminGuard';

interface Block {
  since: string | null;
  joins_pending: number;
  joins_confirmed: number;
  joins_refunded: number;
  signups_student: number;
  signups_parent: number;
  signups_tutor: number;
}

interface Summary {
  settings: { app_launch_date: string | null; join_target: number; target_days: number };
  range: Block;
  cumulative: Block;
  target: { launch_at: string; confirmed: number; days_elapsed: number; days_left: number } | null;
  active_paid_enrollments: number;
  generated_at: string;
}

interface Dashboard {
  range: Range;
  since: string;
  until: string;
  bucket: 'hour' | 'day' | 'week' | 'month';
  summary: Summary;
  paid: { active_now: number; active_at_start: number; added: number; lost: number };
  retention: { eligible: number; retained: number; rate: number | null };
  totals: { signups: number };
  series: {
    signups: { at: string; total: number; student: number; parent: number; tutor: number }[];
    joins: { at: string; active: number; added: number; lost: number }[];
  };
}

const RANGES = [
  { id: '24h', label: '24H' },
  { id: '1w', label: '1W' },
  { id: '1m', label: '1M' },
  { id: '6m', label: '6M' },
  { id: 'ytd', label: 'YTD' },
  { id: 'max', label: 'Max' },
] as const;
type Range = (typeof RANGES)[number]['id'];

const n = (v: number) => v.toLocaleString('en-TT');
const signed = (v: number) => (v > 0 ? `+${n(v)}` : v < 0 ? `−${n(Math.abs(v))}` : '0');

function atFormatter(bucket: Dashboard['bucket']) {
  return (iso: string) => {
    const d = new Date(iso);
    const opts: Intl.DateTimeFormatOptions =
      bucket === 'hour'
        ? { hour: 'numeric', minute: '2-digit' }
        : bucket === 'month'
          ? { month: 'short', year: 'numeric' }
          : { day: 'numeric', month: 'short', ...(bucket === 'week' ? { year: '2-digit' } : {}) };
    return d.toLocaleString('en-TT', { ...opts, timeZone: 'America/Port_of_Spain' });
  };
}

function GoalCard({ summary, onSaved }: { summary: Summary; onSaved: () => void }) {
  const { settings, target } = summary;
  const [editing, setEditing] = useState(false);
  const [goal, setGoal] = useState(String(settings.join_target));
  const [days, setDays] = useState(String(settings.target_days));
  const [launch, setLaunch] = useState(settings.app_launch_date ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setErr(null);
    const res = await fetch('/api/admin/marketing/dashboard', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ join_target: Number(goal), target_days: Number(days), app_launch_date: launch || null }),
    });
    setSaving(false);
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setErr(json?.error ?? 'Could not save');
      return;
    }
    setEditing(false);
    onSaved();
  };

  const total = settings.join_target;
  const confirmed = target?.confirmed ?? summary.cumulative.joins_confirmed;
  const share = Math.min(1, confirmed / total);
  const remaining = Math.max(0, total - confirmed);
  const neededPace = target && target.days_left > 0 ? remaining / target.days_left : null;

  return (
    <Card
      title="Goal"
      subtitle={
        target
          ? `${n(total)} confirmed paid joins in ${settings.target_days} days from ${fmtDate(settings.app_launch_date)}. Day ${Math.min(target.days_elapsed + 1, settings.target_days)}, ${target.days_left} left.`
          : `${n(total)} confirmed paid joins in ${settings.target_days} days. Set a start date to track the pace.`
      }
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <span className="tabular-nums text-gray-900">
          <strong>{n(confirmed)}</strong> / {n(total)} ({Math.round(share * 100)}%)
        </span>
        <span className="text-gray-600">{n(remaining)} to go</span>
        {neededPace !== null ? <span className="text-gray-600">Needs {Math.ceil(neededPace)}/day</span> : null}
      </div>
      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-gray-100">
        <div className="h-full rounded-full bg-itutor-green" style={{ width: `${share * 100}%` }} />
      </div>

      <div className="mt-3 text-sm">
        {editing ? (
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-gray-700">
              Goal
              <NumberInput type="number" min={1} value={goal} onChange={(e) => setGoal(e.target.value)} className="ml-1 w-28 rounded border border-gray-300 px-2 py-1" />
            </label>
            <label className="text-gray-700">
              Days
              <NumberInput type="number" min={1} value={days} onChange={(e) => setDays(e.target.value)} className="ml-1 w-20 rounded border border-gray-300 px-2 py-1" />
            </label>
            <label className="text-gray-700">
              Start date
              <DateInput type="date" value={launch} onChange={(e) => setLaunch(e.target.value)} className="ml-1 rounded border border-gray-300 px-2 py-1" />
            </label>
            <button type="button" disabled={saving} onClick={() => void save()} className="rounded-lg bg-itutor-green px-3 py-1 font-semibold text-white disabled:opacity-40">
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button type="button" onClick={() => setEditing(false)} className="text-gray-600 underline">Cancel</button>
            {err ? <span className="text-red-600">{err}</span> : null}
          </div>
        ) : (
          <button type="button" onClick={() => setEditing(true)} className="text-gray-600 underline">
            Edit goal
          </button>
        )}
      </div>
    </Card>
  );
}

export default function MarketingDashboardPage() {
  const { ready } = useMarketingAdminGuard();
  const [range, setRange] = useState<Range>('1m');
  const [data, setData] = useState<Dashboard | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed' | 'unavailable'>('loading');

  const load = useCallback(async (r: Range) => {
    setState('loading');
    try {
      const res = await fetch(`/api/admin/marketing/dashboard?range=${r}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error();
      if (json.unavailable) { setState('unavailable'); return; }
      setData(json as Dashboard);
      setState('ready');
    } catch {
      setState('failed');
    }
  }, []);

  useEffect(() => {
    if (ready) void load(range);
  }, [ready, range, load]);

  if (!ready) {
    return (
      <DashboardLayout role="admin" userName="Admin">
        <div className="flex items-center justify-center py-20 text-gray-500">Loading…</div>
      </DashboardLayout>
    );
  }

  const s = data?.summary;
  const r = s?.range;
  const fmt = data ? atFormatter(data.bucket) : () => '';
  const rangeLabel = RANGES.find((x) => x.id === range)?.label ?? '';
  const rangeSignups = r ? r.signups_student + r.signups_parent + r.signups_tutor : 0;

  const joinPoints: RangePoint[] = (data?.series.joins ?? []).map((p) => ({
    at: p.at,
    value: p.active,
    detail: [`${signed(p.added)} new`, ...(p.lost ? [`−${n(p.lost)} stopped paying or refunded`] : [])],
  }));
  const signupPoints: RangePoint[] = (data?.series.signups ?? []).map((p) => ({
    at: p.at,
    value: p.total,
    detail: [`+${n(p.student)} students`, `+${n(p.parent)} parents`, `+${n(p.tutor)} tutors`],
  }));

  return (
    <DashboardLayout role="admin" userName="Admin">
      <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
        <AdminBreadcrumb items={[{ label: 'Growth Dashboard' }]} />

        <header className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">Growth</h1>
            <p className="mt-1 max-w-2xl text-gray-600">
              Paid class joins and signups. A paid join counts while the student is still paying for
              the class, so it drops when someone stops paying. Signups only go up.
            </p>
          </div>
          <div className="inline-flex gap-1 rounded-xl border border-gray-200 bg-gray-50 p-1" role="group" aria-label="Time range">
            {RANGES.map((x) => (
              <button
                key={x.id}
                type="button"
                aria-pressed={range === x.id}
                onClick={() => setRange(x.id)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium ${range === x.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
              >
                {x.label}
              </button>
            ))}
          </div>
        </header>

        {state === 'unavailable' ? (
          <p className="mt-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            The growth dashboard is not set up on this environment yet (migrations 311 to 313).
          </p>
        ) : state === 'failed' ? (
          <p className="mt-6 text-sm text-red-600">
            Could not load the dashboard.{' '}
            <button type="button" className="underline" onClick={() => void load(range)}>Try again</button>
          </p>
        ) : !data || !s || !r ? (
          <p className="mt-10 text-center text-gray-500">Loading…</p>
        ) : (
          <div className={`mt-6 space-y-6 ${state === 'loading' ? 'opacity-60' : ''}`}>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat
                label="Active paid joins"
                value={n(data.paid.active_now)}
                tone="green"
                hint={`${signed(data.paid.active_now - data.paid.active_at_start)} in ${rangeLabel}`}
              />
              <Stat
                label={`Signups, ${rangeLabel}`}
                value={n(rangeSignups)}
                hint={`${n(data.totals.signups)} accounts in total`}
              />
              <Stat
                label="Retention"
                value={data.retention.rate === null ? '—' : `${Math.round(data.retention.rate * 100)}%`}
                hint={
                  data.retention.eligible
                    ? `${n(data.retention.retained)} of ${n(data.retention.eligible)} still paying after their first period`
                    : 'No paid join has finished its first period yet'
                }
              />
              <Stat
                label={`New paid joins, ${rangeLabel}`}
                value={n(data.paid.added)}
                hint={data.paid.lost ? `${n(data.paid.lost)} stopped paying or refunded` : 'None stopped paying'}
              />
            </div>

            <Card title="Active paid joins" subtitle="Students still paying for a class, at each point in time.">
              <RangeChart points={joinPoints} label={`Active paid joins, ${rangeLabel}`} formatAt={fmt} />
            </Card>

            <Card title="Signups" subtitle="Total student, parent and tutor accounts, at each point in time.">
              <RangeChart points={signupPoints} label={`Total signups, ${rangeLabel}`} formatAt={fmt} />
            </Card>

            <Card
              title={`Paid joins started in ${rangeLabel}`}
              subtitle="By the date of the first payment. Confirmed once the payment has settled, the student has attended and 14 days have passed without a refund."
            >
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Confirmed" value={n(r.joins_confirmed)} tone="green" />
                <Stat label="Pending" value={n(r.joins_pending)} tone="amber" hint="Paid, not yet confirmed" />
                <Stat label="Refunded" value={n(r.joins_refunded)} tone="red" />
                <Stat label="Still paying" value={n(data.paid.active_now)} hint="All paid joins, right now" />
              </div>
            </Card>

            <Card title={`Signups in ${rangeLabel}`} subtitle="Each account type is its own measure.">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Stat label="Students" value={n(r.signups_student)} />
                <Stat label="Parents" value={n(r.signups_parent)} />
                <Stat label="Tutors" value={n(r.signups_tutor)} />
              </div>
            </Card>

            <GoalCard key={JSON.stringify(s.settings)} summary={s} onSaved={() => void load(range)} />

            <p className="text-xs text-gray-500">
              Test accounts are excluded. When a student stopped paying is taken from the end of their
              last paid period, so past points on the active line are a close estimate. Joins and
              signups by link are on{' '}
              <Link href="/admin/link-tracking" className="underline">Attribution links</Link>.
              Updated {new Date(s.generated_at).toLocaleTimeString('en-TT', { hour: 'numeric', minute: '2-digit' })}.
            </p>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
