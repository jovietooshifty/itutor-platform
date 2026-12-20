'use client';

import { useEffect, useState } from 'react';
import { financeFetch } from './financeFetch';

export type PickedTutor = { id: string; name: string; email: string | null };

/** Search tutors by name or email. */
export default function TutorPicker({
  onPick,
  placeholder = 'Find a tutor…',
  className = 'relative w-full sm:w-72',
  who = 'tutors',
}: {
  onPick: (t: PickedTutor) => void;
  placeholder?: string;
  className?: string;
  /** Search tutors (default) or students and parents. */
  who?: 'tutors' | 'students';
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<PickedTutor[]>([]);

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    const h = setTimeout(async () => {
      try {
        const r = await financeFetch<{ tutors?: PickedTutor[]; people?: PickedTutor[] }>(
          `/api/admin/finance/${who}/search?q=${encodeURIComponent(q.trim())}`
        );
        setResults(r.tutors ?? r.people ?? []);
      } catch {
        setResults([]);
      }
    }, 250);
    return () => clearTimeout(h);
  }, [q, who]);

  return (
    <div className={className}>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-fin-green focus:outline-none focus:ring-2 focus:ring-fin-green/30"
      />
      {results.length > 0 && (
        <ul className="absolute left-0 right-0 z-30 mt-1 max-h-72 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg">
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
