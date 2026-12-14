'use client';

// "Pause all classes" for My Classes, plus the persistent break banner.
//
// TWO STATES, AND THE BANNER IS THE IMPORTANT ONE
// A tutor who paused three weeks ago and forgot needs to see it every time they
// open this page, so the banner is persistent and names the dates rather than
// being a toast that appears once.
//
// It is not a toggle. A break has a mandatory end date, so "Pause All" opens a
// form. Per-class control lives in each class's Danger zone / Manage break.
//
// 13 Dec 2026 (owner): the banner, the button and every class card now read
// the same break state (GET /api/tutor/pause-all uses loadTutorClasses), so
// the button counts only classes NOT already on a break ("Pause 5 classes"
// under five paused cards is gone); booked and running breaks are named apart;
// the result counts everyone told, free classes included; dates are picked in
// fields with a visible placeholder.

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, CheckCircle2, PauseCircle } from 'lucide-react';
import { Button } from '@/components/ui';
import { BreakDateField } from '@/components/tutor/BreakDateField';
import { DsSpinner } from '@/components/UnsavedBar';

type ClassRow = {
  id: string;
  name: string;
  paused: boolean;
  active: boolean;
  start: string | null;
  end: string | null;
};

type State = {
  classes: ClassRow[];
  anyPaused: boolean;
  pausedCount: number;
  activeCount?: number;
  noticeDays: number;
  earliestStart: string;
};

function fmt(iso: string | null): string {
  if (!iso) return '—';
  try {
    // A bare YYYY-MM-DD is a calendar day, not an instant: parsed as UTC
    // midnight it renders as the previous evening in Trinidad.
    const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00Z` : iso;
    return new Date(d).toLocaleDateString('en-TT', {
      day: 'numeric',
      month: 'long',
      timeZone: 'America/Port_of_Spain',
    });
  } catch {
    return iso;
  }
}

const n = (c: number, one: string, many: string) => `${c} ${c === 1 ? one : many}`;

export default function PauseAllClasses({ onChanged }: { onChanged?: () => void } = {}) {
  const router = useRouter();
  const [state, setState] = useState<State | null>(null);
  const [open, setOpen] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/tutor/pause-all', { cache: 'no-store' });
      if (!res.ok) return;
      const json = (await res.json()) as State;
      setState(json);
      setStartDate((prev) => prev || json.earliestStart);
    } catch {
      /* nothing renders */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!state || state.classes.length === 0) return null;

  const pausedRows = state.classes.filter((r) => r.paused);
  const free = state.classes.length - pausedRows.length;
  const activeCount = state.activeCount ?? pausedRows.filter((r) => r.active).length;
  const bookedCount = pausedRows.length - activeCount;

  const dateError =
    startDate && startDate < state.earliestStart
      ? `The break can start on ${fmt(state.earliestStart)} at the earliest.`
      : startDate && endDate && endDate <= startDate
        ? 'The break must end after it starts.'
        : null;
  const missing = !startDate ? 'Pick the day the break starts.' : !endDate ? 'Pick the day the break ends.' : null;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/tutor/pause-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pauseStart: new Date(`${startDate}T12:00:00Z`).toISOString(),
          pauseEnd: new Date(`${endDate}T12:00:00Z`).toISOString(),
        }),
      });
      const json = await res.json();

      if (!res.ok && res.status !== 207) {
        setError(json.error ?? 'That could not be applied.');
        return;
      }

      // 207 means some classes did not pause. A line of text cannot explain
      // that well, so it gets its own page: why, per class, and the fix.
      if (json.failed?.length) {
        try {
          window.sessionStorage.setItem(
            'pauseAll.issues',
            JSON.stringify({
              failed: json.failed,
              applied: json.applied ?? [],
              skipped: json.skipped ?? [],
              start: startDate,
              end: endDate,
              earliest: state.earliestStart,
              noticeDays: state.noticeDays,
            })
          );
        } catch { /* private mode: the page falls back to a plain message */ }
        router.push('/tutor/classes/break-issues');
        return;
      }
      const told: number = json.studentsTold ?? (json.familiesNotified ?? 0) + (json.othersNotified ?? 0);
      const parts: string[] = [];
      if (json.applied?.length) parts.push(`Break booked for ${n(json.applied.length, 'class', 'classes')}`);
      if (json.skipped?.length) parts.push(`${n(json.skipped.length, 'class', 'classes')} already had one`);
      parts.push(told > 0 ? `${n(told, 'family', 'families')} told` : 'nobody enrolled to tell');
      if (json.sessionsCancelled) parts.push(`${n(json.sessionsCancelled, 'session', 'sessions')} cancelled`);
      setResult(parts.join(' · '));
      setOpen(false);
      await load();
      onChanged?.();
    } catch {
      setError('That could not be applied.');
    } finally {
      setBusy(false);
    }
  };

  const bannerTitle =
    activeCount > 0 && bookedCount > 0
      ? `${n(activeCount, 'class is', 'classes are')} on a break, ${n(bookedCount, 'has one', 'have one')} booked`
      : activeCount > 0
        ? `${n(activeCount, 'class is', 'classes are')} on a break`
        : `${n(bookedCount, 'class has', 'classes have')} a break booked`;

  return (
    <div className="flex flex-col gap-ds-3">
      {/* Persistent, not a toast. */}
      {state.anyPaused && (
        <div className="flex items-start gap-ds-2 rounded-ds-card bw-hair border-border bg-surface-sunken px-ds-4 py-ds-3">
          <CalendarClock className="mt-[2px] size-4 shrink-0 text-ink" aria-hidden />
          <div className="min-w-0 text-[14px]">
            <div className="font-extrabold text-ink [text-wrap:balance]">{bannerTitle}</div>
            <ul className="m-0 mt-ds-1 flex list-none flex-col gap-[2px] p-0 text-[13px] leading-[18px] text-ink-muted">
              {pausedRows.map((r) => (
                <li key={r.id} className="[text-wrap:pretty]">
                  <strong className="text-ink">{r.name}</strong>:{' '}
                  {r.active
                    ? `on a break until ${fmt(r.end)}`
                    : r.start
                      ? `break from ${fmt(r.start)} to ${fmt(r.end)}`
                      : `break booked until ${fmt(r.end)}`}
                  .
                </li>
              ))}
            </ul>
            <p className="m-0 mt-ds-2 text-[13px] leading-[18px] text-ink-muted [text-wrap:pretty]">
              New students can&rsquo;t join until each break ends. Billing restarts on its own. To change one, open the class
              and tap Manage break.
            </p>
          </div>
        </div>
      )}

      {result && (
        <div role="status" className="flex items-start gap-ds-2 rounded-ds-card bw-hair border-brand bg-brand-soft px-ds-4 py-ds-3 text-[14px] leading-5 text-ink">
          <CheckCircle2 className="mt-[2px] size-4 shrink-0 text-brand-deep" aria-hidden />
          <span className="min-w-0 [text-wrap:pretty]">{result}</span>
        </div>
      )}

      {free === 0 ? (
        // Nothing left to pause: say so rather than offering a button that
        // would only report "already on a break" for every class.
        <p className="m-0 text-[13px] leading-[18px] text-ink-muted [text-wrap:pretty]">
          Every class already has a break. Change one from the class itself.
        </p>
      ) : !open ? (
        <div>
          <Button
            variant="outline"
            size="md"
            onClick={() => {
              setOpen(true);
              setResult(null);
            }}
          >
            <PauseCircle className="size-4" aria-hidden />
            {pausedRows.length > 0 ? `Pause the other ${n(free, 'class', 'classes')}` : 'Pause all classes'}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-ds-3 rounded-ds-card bw-hair border-border bg-surface-card p-ds-card">
          <div>
            <div className="text-[15px] font-extrabold text-ink">
              {pausedRows.length > 0 ? `Pause the other ${n(free, 'class', 'classes')}` : 'Pause all classes'}
            </div>
            <p className="m-0 mt-[2px] text-[13px] leading-[18px] text-ink-muted [text-wrap:pretty]">
              Stops billing and moves each family&rsquo;s renewal date by the length of the break. Nobody is refunded and places
              are held. Sessions inside the break are cancelled and everyone in each class is told.
            </p>
          </div>

          <p className="m-0 flex items-start gap-ds-2 text-[13px] leading-[18px] text-ink-muted [text-wrap:pretty]">
            <CalendarClock className="mt-[2px] size-4 shrink-0" aria-hidden />
            Families need {state.noticeDays} days&rsquo; notice, so the earliest start is {fmt(state.earliestStart)}.
          </p>

          <div className="grid min-w-0 grid-cols-1 gap-ds-2 sm:grid-cols-2">
            <BreakDateField label="Break starts" value={startDate} min={state.earliestStart} onChange={setStartDate} />
            <BreakDateField
              label="Break ends"
              value={endDate}
              min={startDate && startDate >= state.earliestStart ? startDate : state.earliestStart}
              onChange={setEndDate}
              placeholder="Choose the last day"
            />
          </div>

          <p className="m-0 text-[13px] leading-[18px] text-ink-muted [text-wrap:pretty]">
            Every class comes back on the end date by itself.
            {pausedRows.length > 0 ? ` ${n(pausedRows.length, 'class', 'classes')} already on a break ${pausedRows.length === 1 ? 'is' : 'are'} left alone.` : ''}
          </p>

          {dateError || error ? (
            <p role="alert" className="m-0 text-[13px] font-bold text-danger">{dateError ?? error}</p>
          ) : missing ? (
            <p className="m-0 text-[13px] font-bold text-ink">{missing}</p>
          ) : null}

          <div className="flex flex-wrap gap-ds-2">
            <Button variant="dark" size="md" onClick={submit} disabled={busy || Boolean(missing) || !!dateError}>
              {busy ? <DsSpinner /> : null}
              Pause {n(free, 'class', 'classes')}
            </Button>
            <Button variant="outline" size="md" onClick={() => { setOpen(false); setError(null); }}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
