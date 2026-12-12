'use client';

/**
 * Load more / hide for long admin lists. The data is already in the browser;
 * this only limits how much is rendered.
 *
 *   const more = useShowMore(rows);          // first 25
 *   more.visible.map(...)
 *   <ShowMoreFooter {...more} noun="links" />
 */

import { useEffect, useState } from 'react';

export const SHOW_MORE_STEP = 25;

export function useShowMore<T>(items: readonly T[], step = SHOW_MORE_STEP) {
  const [limit, setLimit] = useState(step);
  // A new filter or range (a different count) starts from the top again.
  // Keyed on the length, not the array, so callers need not memoise it.
  useEffect(() => setLimit(step), [items.length, step]);
  return {
    visible: items.slice(0, limit),
    total: items.length,
    shown: Math.min(limit, items.length),
    step,
    more: () => setLimit((l) => l + step),
    all: () => setLimit(items.length),
    less: () => setLimit(step),
  };
}

export function ShowMoreFooter({
  total,
  shown,
  step,
  more,
  all,
  less,
  noun = 'rows',
  className = '',
}: ReturnType<typeof useShowMore> & { noun?: string; className?: string }) {
  if (total <= step) return null;
  const left = total - shown;
  return (
    <div className={`mt-3 flex flex-wrap items-center gap-3 text-sm ${className}`}>
      <span className="text-gray-500">
        Showing {shown.toLocaleString('en-TT')} of {total.toLocaleString('en-TT')} {noun}
      </span>
      {left > 0 ? (
        <>
          <button type="button" onClick={more} className="rounded-lg border border-gray-300 px-3 py-1 font-semibold text-gray-800 hover:bg-gray-50">
            Load {Math.min(step, left)} more
          </button>
          <button type="button" onClick={all} className="text-gray-600 underline">
            Show all
          </button>
        </>
      ) : null}
      {shown > step ? (
        <button type="button" onClick={less} className="text-gray-600 underline">
          Hide
        </button>
      ) : null}
    </div>
  );
}
