'use client';

/**
 * "Heads up, this clashes" — the schedule-clash warning, in the new design.
 *
 * A clash is information, not a refusal: nobody is stopped from joining a class
 * or booking a lesson because it overlaps something else on the student's
 * schedule. This card says so plainly and the person carries on.
 *
 * - ScheduleConflictCard   just the card, for a message you already have (the
 *                          parent's child check hands one up).
 * - ScheduleConflictNotice a student's own check: give it a class (groupId) or a
 *                          time window (start + end) and it asks
 *                          /api/schedule-conflict, then shows the card or
 *                          nothing. Any failure shows nothing — a warning must
 *                          never get in the way of the thing it warns about.
 */

import { useEffect, useState } from 'react';
import { Warning } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';

export function ScheduleConflictCard({ message, className }: { message: string; className?: string }) {
  return (
    <div
      role="status"
      className={cn(
        'flex items-start gap-ds-3 rounded-ds-card bw-hair border-accent-yellow bg-surface-card p-ds-card',
        className
      )}
    >
      <span
        aria-hidden
        className="flex size-[34px] flex-none items-center justify-center rounded-ds-sm bg-accent-yellow text-ink"
      >
        <Warning size={18} weight="bold" />
      </span>
      <div className="min-w-0">
        <p className="m-0 text-[15px] font-extrabold leading-[19px] text-ink">Heads up: this overlaps</p>
        <p className="m-0 mt-[2px] text-[13px] leading-[18px] text-ink-muted">{message}</p>
      </div>
    </div>
  );
}

export default function ScheduleConflictNotice({
  groupId,
  start,
  end,
  className,
}: {
  groupId?: string | null;
  start?: string | null;
  end?: string | null;
  className?: string;
}) {
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!groupId && !(start && end)) {
      setMessage(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/schedule-conflict', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(groupId ? { groupId } : { start, end }),
        });
        const json = await res.json().catch(() => null);
        if (!cancelled) setMessage(res.ok && json?.message ? String(json.message) : null);
      } catch {
        if (!cancelled) setMessage(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [groupId, start, end]);

  return message ? <ScheduleConflictCard message={message} className={className} /> : null;
}
