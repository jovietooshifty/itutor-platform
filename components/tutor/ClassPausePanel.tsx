'use client';

// Per-class pause control, for the class settings Danger zone.
//
// It sits in the Danger zone because of who it affects, not because it is
// destructive: pausing is fully reversible, but it stops billing and shifts the
// renewal date for EVERY enrolled family at once. That is the same category of
// consequence as deleting the class, and it belongs behind the same deliberate
// click. The copy says so plainly, because the section header promises
// irreversible actions and this one is not — a tutor who reads "irreversible"
// and assumes they cannot undo a pause will avoid a feature built for them.
//
// The form refuses an impossible date before the tutor commits rather than after:
// the earliest legal start comes from the server, so the 7-day notice rule is not
// duplicated here and cannot drift from it.

import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Loader2, PauseCircle, PlayCircle } from 'lucide-react';
import { Button } from '@/components/ui';

type PauseState = {
  className: string | null;
  familyCount: number;
  noticeDays: number;
  earliestStart: string;
  enrolmentClosedUntil: string | null;
  pause: {
    scheduled: boolean;
    active: boolean;
    start: string | null;
    end: string | null;
    adjustedRenewal: string | null;
  };
};

function fmt(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-TT', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'America/Port_of_Spain',
    });
  } catch {
    return iso;
  }
}

export default function ClassPausePanel({ classId, onChanged }: { classId: string; onChanged?: () => void }) {
  const [state, setState] = useState<PauseState | null>(null);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'pause' | 'extend' | 'resume-early'>('pause');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/tutor/classes/${classId}/pause`, { cache: 'no-store' });
      if (!res.ok) return;
      const json = (await res.json()) as PauseState;
      setState(json);
      if (!startDate) setStartDate(json.earliestStart);
    } catch {
      /* the panel simply does not render */
    }
  }, [classId, startDate]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId]);

  if (!state) return null;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const body =
        mode === 'pause'
          ? { action: 'pause', pauseStart: toIso(startDate), pauseEnd: toIso(endDate) }
          : mode === 'extend'
            ? { action: 'extend', newPauseEnd: toIso(endDate) }
            : { action: 'resume-early', newResumeAt: toIso(endDate) };

      const res = await fetch(`/api/tutor/classes/${classId}/pause`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();

      if (!res.ok) {
        setError(json.message ?? json.error ?? 'That could not be applied.');
        return;
      }

      const told = json.familiesNotified ?? 0;
      // Roster members who are not billable families (free-class members, secure spots).
      const others: number = json.othersNotified ?? 0;
      const othersLine = others > 0 ? ` ${others} other student${others === 1 ? '' : 's'} on the class told.` : '';
      const sessionsLine =
        typeof json.sessionsCancelled === 'number' && json.sessionsCancelled > 0
          ? ` ${json.sessionsCancelled} session${json.sessionsCancelled === 1 ? '' : 's'} in the break ${json.sessionsCancelled === 1 ? 'was' : 'were'} cancelled and students told.`
          : '';
      setNotice(
        ((json.familiesAffected ?? 0) === 0
          ? others > 0
            ? `Break saved.${othersLine}`
            : 'Break saved. No enrolled families to tell.'
          : `Break saved. ${told} of ${json.familiesAffected} ${json.familiesAffected === 1 ? 'family' : 'families'} told.${othersLine}`) + sessionsLine
      );
      setOpen(false);
      await load();
      onChanged?.();
    } catch {
      setError('That could not be applied.');
    } finally {
      setBusy(false);
    }
  };

  const p = state.pause;
  const FIELD =
    'mt-1 block h-11 min-h-[44px] w-full min-w-0 max-w-full appearance-none rounded-ds-sm bw-hair border-border bg-surface-card px-3 text-[15px] text-ink';
  const families = `${state.familyCount} ${state.familyCount === 1 ? 'family' : 'families'}`;
  const startError =
    mode === 'pause' && startDate && startDate < state.earliestStart
      ? `The earliest start is ${fmt(state.earliestStart)}.`
      : mode === 'pause' && startDate && endDate && endDate <= startDate
        ? 'The break must end after it starts.'
        : null;

  return (
    <div className="w-full min-w-0 rounded-ds-card bw-hair border-border bg-surface-card p-ds-card">
      <div className="flex items-start gap-ds-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-sunken text-ink">
          {p.scheduled ? <PlayCircle className="size-5" /> : <PauseCircle className="size-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-extrabold text-ink">{p.scheduled ? 'Class break' : 'Pause this class'}</div>

          {p.scheduled ? (
            <div className="mt-[2px] text-[13px] leading-[18px] text-ink-muted">
              {p.active ? 'On break' : 'Break scheduled'} from <strong className="text-ink">{fmt(p.start)}</strong> until{' '}
              <strong className="text-ink">{fmt(p.end)}</strong>.
              {p.adjustedRenewal && (
                <> Renewal moved to <strong className="text-ink">{fmt(p.adjustedRenewal)}</strong>.</>
              )}{' '}
              Places are held and new enrolment is closed until it ends.
            </div>
          ) : (
            <div className="mt-[2px] text-[13px] leading-[18px] text-ink-muted">
              Stops billing and moves each renewal date by the length of the break. Nobody is refunded.
              Sessions during the break are cancelled, and students and parents are told. New students
              can&rsquo;t join until it ends. Places are held. <strong className="text-ink">You can undo it.</strong>
            </div>
          )}

          {notice && <div role="status" className="mt-ds-2 text-[13px] font-bold text-ink">{notice}</div>}

          {!open && (
            <div className="mt-ds-3 flex flex-wrap gap-ds-2">
              {p.scheduled ? (
                <>
                  <Button variant="outline" size="sm" onClick={() => { setMode('extend'); setEndDate(''); setOpen(true); }}>
                    Extend the break
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => { setMode('resume-early'); setEndDate(''); setOpen(true); }}>
                    Come back sooner
                  </Button>
                </>
              ) : (
                <Button variant="outline" size="sm" onClick={() => { setMode('pause'); setOpen(true); }}>
                  Schedule a break
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {open && (
        <div className="mt-ds-3 flex min-w-0 flex-col gap-ds-3 bw-t-hair border-line-soft pt-ds-3">
          {/* Every action needs the same notice, including coming back sooner:
              a family charged ahead of schedule has a legitimate grievance. */}
          <p className="m-0 flex items-start gap-ds-2 text-[13px] leading-[18px] text-ink-muted">
            <CalendarClock className="mt-[2px] size-4 shrink-0" />
            Families need {state.noticeDays} days&rsquo; notice. Earliest date: {fmt(state.earliestStart)}.
          </p>

          <div className="grid min-w-0 grid-cols-1 gap-ds-2 sm:grid-cols-2">
            {mode === 'pause' && (
              <label className="block min-w-0 text-[13px] font-bold text-ink-muted">
                Break starts
                <input type="date" value={startDate} min={state.earliestStart} onChange={(e) => setStartDate(e.target.value)} className={FIELD} />
              </label>
            )}
            <label className="block min-w-0 text-[13px] font-bold text-ink-muted">
              {mode === 'resume-early' ? 'Comes back on' : 'Break ends'}
              <input
                type="date"
                value={endDate}
                min={mode === 'pause' && startDate ? startDate : state.earliestStart}
                onChange={(e) => setEndDate(e.target.value)}
                className={FIELD}
              />
            </label>
          </div>

          {/* An end date is mandatory: a break with no end never auto-resumes,
              the one shape that could leave a class paused indefinitely. */}
          <p className="m-0 text-[13px] leading-[18px] text-ink-muted">
            {mode === 'resume-early'
              ? 'Families are told the class is coming back earlier.'
              : 'Billing restarts on the end date by itself.'}
          </p>

          {(startError || error) && <p role="alert" className="m-0 text-[13px] font-bold text-danger">{startError ?? error}</p>}

          <div className="flex flex-wrap gap-ds-2">
            <Button
              variant="dark"
              size="md"
              onClick={submit}
              disabled={busy || !endDate || (mode === 'pause' && !startDate) || !!startError}
            >
              {busy && <Loader2 className="size-4 animate-spin" />}
              {mode === 'pause' ? (state.familyCount > 0 ? `Pause and notify ${families}` : 'Schedule the break') : mode === 'extend' ? 'Extend and notify' : 'Confirm and notify'}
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

/** Midday UTC, so a date picked in Trinidad does not land on the previous day. */
function toIso(date: string): string {
  return new Date(`${date}T12:00:00Z`).toISOString();
}
