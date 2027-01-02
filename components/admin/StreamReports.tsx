'use client';

// Open reports on class stream posts and replies (migration 347).

import { useCallback, useEffect, useState } from 'react';

type Report = {
  id: string;
  reason: string;
  details: string | null;
  excerpt: string | null;
  reply_id: string | null;
  created_at: string;
  reporter: { full_name: string | null; email: string | null } | null;
  reported: { id: string; full_name: string | null; email: string | null } | null;
};

export default function StreamReports() {
  const [reports, setReports] = useState<Report[]>([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/stream-reports', { cache: 'no-store' });
    if (!res.ok) return setError('Could not load class post reports.');
    setError('');
    setReports((await res.json()).reports ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (id: string, action: 'remove' | 'dismiss') => {
    const res = await fetch('/api/admin/stream-reports', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action }),
    });
    if (!res.ok) return setError('That did not work. Try again.');
    void load();
  };

  return (
    <section className="mt-8">
      <h2 className="text-lg font-bold text-gray-900">Class post reports</h2>
      <p className="mb-3 text-sm text-gray-500">Review within 24 hours. To suspend someone, open their account.</p>
      {error && <p role="alert" className="mb-3 text-sm text-red-700">{error}</p>}
      {reports.length === 0 ? (
        <p className="rounded-2xl border border-gray-200 bg-white py-8 text-center text-gray-500">No open reports.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {reports.map((r) => (
            <li key={r.id} className="rounded-2xl border border-gray-200 bg-white p-4 text-sm text-gray-700">
              <p>
                <span className="font-semibold">{r.reporter?.full_name ?? r.reporter?.email ?? 'Unknown'}</span> reported a{' '}
                {r.reply_id ? 'reply' : 'post'} by{' '}
                {r.reported ? (
                  <a href={`/admin/accounts/${r.reported.id}`} className="font-semibold text-red-700 underline">
                    {r.reported.full_name ?? r.reported.email}
                  </a>
                ) : (
                  'a deleted account'
                )}{' '}
                ({r.reason}, {new Date(r.created_at).toLocaleString()})
              </p>
              {r.excerpt && <blockquote className="mt-2 whitespace-pre-wrap border-l-4 border-red-300 bg-gray-50 px-3 py-2">{r.excerpt}</blockquote>}
              {r.details && <p className="mt-2">Note: {r.details}</p>}
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => act(r.id, 'remove')} className="rounded-lg bg-gray-900 px-3 py-1.5 text-xs font-semibold text-white">Remove content</button>
                <button type="button" onClick={() => act(r.id, 'dismiss')} className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold">Dismiss</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
