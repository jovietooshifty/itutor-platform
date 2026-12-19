'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '@/lib/finance/money';
import { ACTIVITY_TYPES, type ActivityType } from '@/lib/finance/activityLabels';
import { financeFetch } from './financeFetch';
import { ErrorBox, btnSecondary } from './Modal';

type Entry = { id: string; when: string; who: string; action: string; type: ActivityType | null; what: string; note: string | null };

export default function ActivityView() {
  const [type, setType] = useState<ActivityType | ''>('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const url = useCallback(
    (before?: string) => {
      const p = new URLSearchParams();
      if (type) p.set('type', type);
      if (search) p.set('q', search);
      if (before) p.set('before', before);
      return `/api/admin/finance/activity?${p.toString()}`;
    },
    [type, search]
  );

  useEffect(() => {
    setEntries(null);
    financeFetch<{ entries: Entry[]; next: string | null }>(url())
      .then((r) => {
        setEntries(r.entries);
        setNext(r.next);
        setError(null);
      })
      .catch((e) => setError((e as Error).message));
  }, [url]);

  useEffect(() => {
    const h = setTimeout(() => setSearch(q.trim()), 350);
    return () => clearTimeout(h);
  }, [q]);

  async function more() {
    if (!next) return;
    setLoadingMore(true);
    try {
      const r = await financeFetch<{ entries: Entry[]; next: string | null }>(url(next));
      setEntries((e) => [...(e ?? []), ...r.entries]);
      setNext(r.next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-fin-navy">Activity log</h2>
          <p className="text-sm text-gray-500">Every finance action, newest first.</p>
        </div>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search admin, action, note…"
          aria-label="Search the activity log"
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm sm:w-72"
        />
      </div>

      <div className="flex flex-wrap gap-2" role="tablist">
        {[{ key: '' as const, label: 'All' }, ...ACTIVITY_TYPES].map((t) => (
          <button
            key={t.key || 'all'}
            type="button"
            role="tab"
            aria-selected={type === t.key}
            onClick={() => setType(t.key)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${type === t.key ? 'bg-fin-navy text-white' : 'bg-white text-gray-700 ring-1 ring-gray-200 hover:bg-gray-50'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <ErrorBox>{error}</ErrorBox>

      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
        <table className="w-full min-w-[680px] text-sm">
          <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-2">When</th>
              <th className="px-4 py-2">Admin</th>
              <th className="px-4 py-2">What happened</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {!entries && <tr><td colSpan={3} className="px-4 py-10 text-center text-gray-400">Loading…</td></tr>}
            {entries && entries.length === 0 && <tr><td colSpan={3} className="px-4 py-10 text-center text-gray-400">Nothing logged here.</td></tr>}
            {entries?.map((e) => (
              <tr key={e.id}>
                <td className="px-4 py-2 whitespace-nowrap text-gray-600">{formatDateTime(e.when)}</td>
                <td className="px-4 py-2 text-xs">{e.who}</td>
                <td className="px-4 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {e.type && (
                      <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide text-gray-600">
                        {ACTIVITY_TYPES.find((t) => t.key === e.type)?.label}
                      </span>
                    )}
                    <span>{e.what}</span>
                  </div>
                  {e.note && !e.what.includes(e.note) && <div className="text-xs text-gray-500">{e.note}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {next && (
        <div className="flex justify-center">
          <button type="button" onClick={more} disabled={loadingMore} className={btnSecondary}>{loadingMore ? 'Loading…' : 'Show older'}</button>
        </div>
      )}
    </div>
  );
}
