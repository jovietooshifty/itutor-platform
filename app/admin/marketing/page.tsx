'use client';

/**
 * /admin/marketing — the growth dashboard, and the marketing role's home.
 *
 * Leads with confirmed paid joins against the target (5,000 in the first 90
 * days of the app) and the daily pace still needed, then the joins still
 * pending or refunded, then signups as separate measures (Marketing Admin
 * Account Spec; company dashboard guide: actual versus target first).
 *
 * Every number comes from marketing_growth_summary() (migration 312).
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import DashboardLayout from '@/components/DashboardLayout';
import AdminBreadcrumb from '@/components/admin/AdminBreadcrumb';
import { Card, Stat, fmtDate } from '@/components/admin/demand/DemandUi';
import { useMarketingAdminGuard } from '@/lib/hooks/useMarketingAdminGuard';

interface Block {
  since: string | null;
  until?: string | null;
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

type Preset = '7' | '30' | '90' | 'custom';

const n = (v: number) => v.toLocaleString('en-TT');

function trinidadToday() {
  return new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
function daysBefore(day: string, days: number) {
  return new Date(Date.parse(`${day}T12:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
}

function TargetCard({ summary, isAdmin, onSaved }: { summary: Summary; isAdmin: boolean; onSaved: () => void }) {
  const { settings, target } = summary;
  const [editing, setEditing] = useState(false);
  const [launch, setLaunch] = useState(settings.app_launch_date ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setErr(null);
    const res = await fetch('/api/admin/marketing/dashboard', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_launch_date: launch || null }),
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

  const goal = settings.join_target;
  const confirmed = target?.confirmed ?? summary.cumulative.joins_confirmed;
  const share = Math.min(1, confirmed / goal);
  const remaining = Math.max(0, goal - confirmed);
  const plannedPace = goal / settings.target_days;
  const neededPace = target && target.days_left > 0 ? remaining / target.days_left : null;
  const expectedByNow = target ? Math.round(plannedPace * target.days_elapsed) : null;

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Confirmed paid joins</p>
          <p className="mt-1 text-5xl font-bold tabular-nums text-gray-900">
            {n(confirmed)}
            <span className="ml-2 text-2xl font-semibold text-gray-400">/ {n(goal)}</span>
          </p>
          <p className="mt-1 text-sm text-gray-600">
            {target
              ? `Day ${Math.min(target.days_elapsed + 1, settings.target_days)} of ${settings.target_days} since launch on ${fmtDate(settings.app_launch_date)}`
              : 'All time. Set the app launch date to track the 90-day target.'}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 text-right sm:min-w-[18rem]">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Pace needed</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900">
              {neededPace === null ? '—' : `${Math.ceil(neededPace)}/day`}
            </p>
            <p className="text-xs text-gray-500">Planned {Math.round(plannedPace)}/day</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Days left</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900">{target ? target.days_left : '—'}</p>
            <p className="text-xs text-gray-500">{n(remaining)} joins to go</p>
          </div>
        </div>
      </div>

      <div className="mt-5" aria-label={`${Math.round(share * 100)}% of target`}>
        <div className="relative h-3 w-full overflow-hidden rounded-full bg-gray-100">
          <div className="h-full rounded-full bg-itutor-green" style={{ width: `${share * 100}%` }} />
          {expectedByNow !== null ? (
            <div
              className="absolute top-0 h-full w-0.5 bg-gray-700"
              style={{ left: `${Math.min(100, (expectedByNow / goal) * 100)}%` }}
              title={`On plan: ${n(expectedByNow)} by today`}
            />
          ) : null}
        </div>
        <div className="mt-1 flex justify-between text-xs text-gray-500">
          <span>{Math.round(share * 100)}% of target</span>
          {expectedByNow !== null ? (
            <span>
              {confirmed >= expectedByNow ? 'Ahead of' : 'Behind'} plan ({n(expectedByNow)} by today)
            </span>
          ) : null}
        </div>
      </div>

      {isAdmin ? (
        <div className="mt-4 text-sm">
          {editing ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-gray-700">
                App launch date{' '}
                <input type="date" value={launch} onChange={(e) => setLaunch(e.target.value)} className="ml-1 rounded border border-gray-300 px-2 py-1" />
              </label>
              <button type="button" disabled={saving} onClick={() => void save()} className="rounded-lg bg-itutor-green px-3 py-1 font-semibold text-white disabled:opacity-40">
                Save
              </button>
              <button type="button" onClick={() => setEditing(false)} className="text-gray-600 underline">Cancel</button>
              {err ? <span className="text-red-600">{err}</span> : null}
            </div>
          ) : (
            <button type="button" onClick={() => setEditing(true)} className="text-gray-600 underline">
              {settings.app_launch_date ? 'Change launch date' : 'Set launch date'}
            </button>
          )}
        </div>
      ) : null}
    </section>
  );
}

export default function MarketingDashboardPage() {
  const { ready, role } = useMarketingAdminGuard();
  const [preset, setPreset] = useState<Preset>('30');
  const [to, setTo] = useState(trinidadToday());
  const [from, setFrom] = useState(daysBefore(trinidadToday(), 29));
  const [summary, setSummary] = useState<Summary | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed' | 'unavailable'>('loading');

  const load = useCallback(async (f: string, t: string) => {
    setState('loading');
    try {
      const res = await fetch(`/api/admin/marketing/dashboard?from=${f}&to=${t}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error();
      if (json.unavailable) { setState('unavailable'); return; }
      setSummary(json.summary as Summary);
      setState('ready');
    } catch {
      setState('failed');
    }
  }, []);

  useEffect(() => {
    if (ready) void load(from, to);
  }, [ready, from, to, load]);

  const choose = (p: Preset) => {
    setPreset(p);
    if (p === 'custom') return;
    const today = trinidadToday();
    setTo(today);
    setFrom(daysBefore(today, Number(p) - 1));
  };

  if (!ready) {
    return (
      <DashboardLayout role="admin" userName="Admin">
        <div className="flex items-center justify-center py-20 text-gray-500">Loading…</div>
      </DashboardLayout>
    );
  }

  const r = summary?.range;
  const c = summary?.cumulative;
  const rangeSignups = r ? r.signups_student + r.signups_parent + r.signups_tutor : 0;

  return (
    <DashboardLayout role="admin" userName="Admin">
      <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
        <AdminBreadcrumb items={[{ label: 'Growth Dashboard' }]} />

        <header className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">Growth</h1>
            <p className="mt-1 max-w-2xl text-gray-600">
              A paid join is a student&apos;s first payment for a class. It is confirmed once the
              payment has settled, the student has attended a session and 14 days have passed
              without a refund.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="inline-flex gap-1 rounded-xl border border-gray-200 bg-gray-50 p-1">
              {(['7', '30', '90', 'custom'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => choose(p)}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium ${preset === p ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
                >
                  {p === 'custom' ? 'Custom' : `${p} days`}
                </button>
              ))}
            </div>
            {preset === 'custom' ? (
              <div className="flex items-center gap-1 text-sm">
                <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className="rounded border border-gray-300 px-2 py-1" />
                <span className="text-gray-500">to</span>
                <input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} className="rounded border border-gray-300 px-2 py-1" />
              </div>
            ) : null}
          </div>
        </header>

        {state === 'unavailable' ? (
          <p className="mt-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            The growth dashboard is not set up on this environment yet (migrations 311 and 312).
          </p>
        ) : state === 'failed' ? (
          <p className="mt-6 text-sm text-red-600">
            Could not load the dashboard.{' '}
            <button type="button" className="underline" onClick={() => void load(from, to)}>Try again</button>
          </p>
        ) : !summary || !r || !c ? (
          <p className="mt-10 text-center text-gray-500">Loading…</p>
        ) : (
          <div className="mt-6 space-y-6">
            <TargetCard summary={summary} isAdmin={role === 'admin'} onSaved={() => void load(from, to)} />

            <Card
              title={`Paid joins, ${fmtDate(`${from}T12:00:00Z`)} – ${fmtDate(`${to}T12:00:00Z`)}`}
              subtitle="By the date of the joining payment."
            >
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Confirmed" value={n(r.joins_confirmed)} tone="green" />
                <Stat label="Pending" value={n(r.joins_pending)} tone="amber" hint="Paid, not yet confirmed" />
                <Stat label="Refunded" value={n(r.joins_refunded)} tone="red" />
                <Stat
                  label="Active paid enrollments"
                  value={n(summary.active_paid_enrollments)}
                  hint="Right now; not cumulative"
                />
              </div>
            </Card>

            <Card
              title="Signups"
              subtitle={`${n(rangeSignups)} accounts in this range. Each account type is its own measure.`}
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Stat label="Students" value={n(r.signups_student)} hint={`${n(c.signups_student)} ${c.since ? 'since launch' : 'all time'}`} />
                <Stat label="Parents" value={n(r.signups_parent)} hint={`${n(c.signups_parent)} ${c.since ? 'since launch' : 'all time'}`} />
                <Stat label="Tutors" value={n(r.signups_tutor)} hint={`${n(c.signups_tutor)} ${c.since ? 'since launch' : 'all time'}`} />
              </div>
            </Card>

            <Card title={c.since ? 'Since app launch' : 'All time'} subtitle="Cumulative paid joins.">
              <div className="grid grid-cols-3 gap-3">
                <Stat label="Confirmed" value={n(c.joins_confirmed)} tone="green" />
                <Stat label="Pending" value={n(c.joins_pending)} tone="amber" />
                <Stat label="Refunded" value={n(c.joins_refunded)} tone="red" />
              </div>
            </Card>

            <p className="text-xs text-gray-500">
              Test accounts are excluded. Joins and signups by link are on{' '}
              <Link href="/admin/link-tracking" className="underline">Attribution links</Link>.
              Updated {new Date(summary.generated_at).toLocaleTimeString('en-TT', { hour: 'numeric', minute: '2-digit' })}.
            </p>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
