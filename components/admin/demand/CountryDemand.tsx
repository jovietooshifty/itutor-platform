'use client';

/**
 * Country demand (Dec 7 review): where students, parents, tutors and paid
 * class joins come from, by the country chosen at sign-up, to guide ad
 * targeting. Self-contained: fetches /api/admin/demand/countries.
 */

import { useEffect, useMemo, useState } from 'react';
import { Card, Stat } from '@/components/admin/demand/DemandUi';
import { ShowMoreFooter, useShowMore } from '@/components/admin/ShowMore';

interface CountryRow {
  country: string | null;
  students: number;
  parents: number;
  tutors: number;
  paid_joins: number;
  active_paid: number;
}

type SortKey = 'paid_joins' | 'students' | 'parents' | 'tutors';

const n = (v: number) => v.toLocaleString('en-TT');

let regionNames: Intl.DisplayNames | null = null;
function countryName(code: string | null) {
  if (!code) return 'Unknown';
  try {
    regionNames ??= new Intl.DisplayNames(['en'], { type: 'region' });
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
}

export default function CountryDemand({ days }: { days: '7' | '30' | '90' | 'all' }) {
  const [rows, setRows] = useState<CountryRow[] | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed' | 'unavailable'>('loading');
  const [sort, setSort] = useState<SortKey>('paid_joins');

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    fetch(`/api/admin/demand/countries${days === 'all' ? '' : `?days=${days}`}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error();
        if (json.unavailable) { setState('unavailable'); return; }
        setRows(json.rows as CountryRow[]);
        setState('ready');
      })
      .catch(() => { if (!cancelled) setState('failed'); });
    return () => { cancelled = true; };
  }, [days]);

  const sorted = useMemo(
    () =>
      [...(rows ?? [])].sort(
        (a, b) =>
          // Unknown always last: it is not a place to target.
          Number(a.country === null) - Number(b.country === null) ||
          b[sort] - a[sort] ||
          b.students + b.parents + b.tutors - (a.students + a.parents + a.tutors)
      ),
    [rows, sort]
  );
  const more = useShowMore(sorted, 15);

  const totals = useMemo(() => {
    const t = { students: 0, parents: 0, tutors: 0, paid_joins: 0, countries: 0 };
    for (const r of rows ?? []) {
      t.students += r.students;
      t.parents += r.parents;
      t.tutors += r.tutors;
      t.paid_joins += r.paid_joins;
      if (r.country) t.countries += 1;
    }
    return t;
  }, [rows]);

  if (state === 'unavailable') {
    return (
      <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
        Country demand is not set up on this environment yet (migration 313).
      </p>
    );
  }
  if (state === 'failed') return <p className="text-sm text-red-600">Could not load country demand.</p>;
  if (!rows) return <p className="py-16 text-center text-gray-500">Loading…</p>;

  const th = (key: SortKey, label: string) => (
    <th className="py-2 pr-3 text-right">
      <button
        type="button"
        onClick={() => setSort(key)}
        className={`uppercase tracking-wide ${sort === key ? 'font-bold text-gray-900' : 'text-gray-500 hover:text-gray-900'}`}
        aria-pressed={sort === key}
      >
        {label}{sort === key ? ' ↓' : ''}
      </button>
    </th>
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Countries" value={n(totals.countries)} />
        <Stat label="Students" value={n(totals.students)} />
        <Stat label="Parents" value={n(totals.parents)} />
        <Stat label="Tutors" value={n(totals.tutors)} />
        <Stat label="Paid class joins" value={n(totals.paid_joins)} tone="green" />
      </div>

      <Card
        title="By country"
        subtitle="The country chosen at sign-up. Accounts are counted by when they were created and paid joins by when they were paid. Unknown is mostly Google sign-ups, which are not asked for a country."
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-left text-xs text-gray-500">
                <th className="py-2 pr-3 uppercase tracking-wide">Country</th>
                {th('paid_joins', 'Paid joins')}
                {th('students', 'Students')}
                {th('parents', 'Parents')}
                {th('tutors', 'Tutors')}
              </tr>
            </thead>
            <tbody>
              {more.visible.map((r) => (
                <tr key={r.country ?? 'unknown'} className="border-b border-gray-100">
                  <td className={`py-2 pr-3 ${r.country ? 'font-medium text-gray-900' : 'italic text-gray-500'}`}>
                    {countryName(r.country)}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    <span className="font-semibold">{n(r.paid_joins)}</span>
                    {r.paid_joins ? <span className="block text-xs text-gray-500">{n(r.active_paid)} still paying</span> : null}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">{n(r.students)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{n(r.parents)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{n(r.tutors)}</td>
                </tr>
              ))}
              {sorted.length === 0 ? (
                <tr><td colSpan={5} className="py-6 text-center text-gray-500">No accounts in this period.</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ShowMoreFooter {...more} noun="countries" />
      </Card>
    </div>
  );
}
