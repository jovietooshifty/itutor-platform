'use client';

// Per-class pause control, for the class settings Danger zone and the Manage
// class "Pause / Manage break" sheet.
//
// It sits in the Danger zone because of who it affects, not because it is
// destructive: pausing is fully reversible, but it stops billing and shifts the
// renewal date for EVERY enrolled family at once. The copy says so plainly.
//
// The form refuses an impossible date before the tutor commits rather than after:
// the earliest legal start comes from the server (lib/payments/tutorPause:
// today in Trinidad + 7 calendar days), so the notice rule is not duplicated
// here and cannot drift from it.
//
// 13 Dec 2026 (owner): the saved state is a real success note (icon + tone)
// rather than bold text; once a break exists the action reads "Edit break";
// the end date has a visible placeholder and the button explains what is
// missing instead of sitting greyed out with no reason.
//
// 16 Dec 2026 (owner): "Cancel break" takes an announced break off, with a
// confirm step that tells every family, and ONLY before the break's start date.
// From that day it is gone (extend or come back sooner instead); the server
// refuses too, see cancelTutorPause.

import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, PauseCircle, PlayCircle } from 'lucide-react';
import { Button, Segmented } from '@/components/ui';
import { BreakDateField } from '@/components/tutor/BreakDateField';
import { DsSpinner } from '@/components/UnsavedBar';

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

type Mode = 'pause' | 'extend' | 'resume-early';

function fmt(iso: string | null): string {
  if (!iso) return '—';
  try {
    // A bare YYYY-MM-DD is a calendar day: read at noon UTC so Trinidad shows the same day.
    const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00Z` : iso;
    return new Date(d).toLocaleDateString('en-TT', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'America/Port_of_Spain',
    });
  } catch {
    return iso;
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default function ClassPausePanel({ classId, onChanged }: { classId: string; onChanged?: () => void }) {
  const [state, setState] = useState<PauseState | null>(null);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>('pause');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/tutor/classes/${classId}/pause`, { cache: 'no-store' });
      if (!res.ok) return;
      const json = (await res.json()) as PauseState;
      setState(json);
      setStartDate((prev) => prev || json.earliestStart);
    } catch {
      /* the panel simply does not render */
    }
  }, [classId]);

  useEffect(() => {
    void load();
  }, [load]);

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

      // Everyone told, paying or not (free-class members have no payment rows).
      const told: number = json.studentsTold ?? (json.familiesNotified ?? 0) + (json.othersNotified ?? 0);
      const cancelled: number = typeof json.sessionsCancelled === 'number' ? json.sessionsCancelled : 0;
      const what = mode === 'pause' ? 'Break saved.' : mode === 'extend' ? 'Break extended.' : 'Return date moved.';
      const toldLine = told > 0 ? ` ${plural(told, 'family', 'families')} told.` : ' Nobody is enrolled yet, so nobody needed telling.';
      const sessionsLine = cancelled > 0 ? ` ${plural(cancelled, 'session', 'sessions')} in the break cancelled.` : '';
      setNotice(`${what}${toldLine}${sessionsLine}`);
      setOpen(false);
      await load();
      onChanged?.();
    } catch {
      setError('That could not be applied.');
    } finally {
      setBusy(false);
    }
  };

  const cancelBreak = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/tutor/classes/${classId}/pause`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel' }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.message ?? json.error ?? 'The break could not be cancelled.');
        // Part of the class may have come off: show what is true now.
        await load();
        return;
      }
      const told: number = json.studentsTold ?? 0;
      const back: number = typeof json.sessionsRestored === 'number' ? json.sessionsRestored : 0;
      const toldLine = told > 0 ? ` ${plural(told, 'family', 'families')} told.` : '';
      const backLine = back > 0 ? ` ${plural(back, 'session', 'sessions')} back on the schedule.` : '';
      setNotice(`Break cancelled.${toldLine}${backLine}`);
      setConfirmCancel(false);
      setOpen(false);
      setEndDate('');
      await load();
      onChanged?.();
    } catch {
      setError('The break could not be cancelled.');
    } finally {
      setBusy(false);
    }
  };

  const p = state.pause;
  // Judged by the date, not just `active`: the job that stamps a break as running
  // is a cron, so a break whose start has passed may not read as active yet.
  const canCancel = p.scheduled && !p.active && !(p.start && new Date(p.start).getTime() <= Date.now());
  const families = plural(state.familyCount, 'family', 'families');
  const startError =
    mode === 'pause' && startDate && startDate < state.earliestStart
      ? `The earliest start is ${fmt(state.earliestStart)}.`
      : mode === 'pause' && startDate && endDate && endDate <= startDate
        ? 'The break must end after it starts.'
        : mode !== 'pause' && endDate && endDate < state.earliestStart
          ? `The earliest date is ${fmt(state.earliestStart)}.`
          : null;
  // Said instead of a silently greyed-out button (owner: "it did not work").
  const missing = !endDate
    ? mode === 'resume-early'
      ? 'Pick the day the class comes back.'
      : 'Pick the day the break ends.'
    : mode === 'pause' && !startDate
      ? 'Pick the day the break starts.'
      : null;

  const openEdit = () => {
    setConfirmCancel(false);
    setMode('extend');
    setEndDate('');
    setError(null);
    setNotice(null);
    setOpen(true);
  };

  return (
    <div className="w-full min-w-0 rounded-ds-card bw-hair border-border bg-surface-card p-ds-card">
      <div className="flex items-start gap-ds-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-sunken text-ink">
          {p.scheduled ? <PlayCircle className="size-5" /> : <PauseCircle className="size-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-extrabold text-ink">{p.scheduled ? 'Class break' : 'Pause this class'}</div>

          {p.scheduled ? (
            <div className="mt-[2px] text-[13px] leading-[18px] text-ink-muted [text-wrap:pretty]">
              {p.active ? 'On a break' : 'Break booked'}
              {p.start ? (
                <>
                  {' '}from <strong className="text-ink">{fmt(p.start)}</strong>
                </>
              ) : null}{' '}
              until <strong className="text-ink">{fmt(p.end)}</strong>.
              {p.adjustedRenewal && (
                <> Renewal moved to <strong className="text-ink">{fmt(p.adjustedRenewal)}</strong>.</>
              )}{' '}
              Places are held and new students can&rsquo;t join until it ends.
            </div>
          ) : (
            <div className="mt-[2px] text-[13px] leading-[18px] text-ink-muted [text-wrap:pretty]">
              Stops billing and moves each renewal date by the length of the break. Nobody is refunded.
              Sessions during the break are cancelled, and students and parents are told. New students
              can&rsquo;t join until it ends. Places are held. <strong className="text-ink">You can undo it.</strong>
            </div>
          )}
        </div>
      </div>

      {notice ? (
        <div
          role="status"
          className="mt-ds-3 flex items-start gap-ds-2 rounded-ds-sm bw-hair border-brand bg-brand-soft px-ds-3 py-ds-2 text-[14px] leading-5 text-ink"
        >
          <CheckCircle2 className="mt-[2px] size-4 shrink-0 text-brand-deep" aria-hidden />
          <span className="min-w-0 [text-wrap:pretty]">{notice}</span>
        </div>
      ) : null}

      {!open && (
        <div className="mt-ds-3 flex flex-wrap gap-ds-2">
          {p.scheduled ? (
            <>
              <Button variant="outline" size="sm" onClick={openEdit}>
                Edit break
              </Button>
              {canCancel ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setError(null);
                    setNotice(null);
                    setConfirmCancel(true);
                  }}
                  disabled={confirmCancel}
                >
                  Cancel break
                </Button>
              ) : null}
            </>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setMode('pause');
                setError(null);
                setNotice(null);
                setOpen(true);
              }}
            >
              Schedule a break
            </Button>
          )}
        </div>
      )}

      {confirmCancel && !open && (
        <div
          role="alertdialog"
          aria-label="Cancel this break"
          className="mt-ds-3 flex min-w-0 flex-col gap-ds-3 bw-t-hair border-line-soft pt-ds-3"
        >
          <p className="m-0 text-[14px] font-bold leading-5 text-ink [text-wrap:pretty]">Cancel this break?</p>
          <p className="m-0 text-[13px] leading-[18px] text-ink-muted [text-wrap:pretty]">
            Nothing has stopped yet, so payments do not change. New students can join again, and sessions that were cancelled for the break come back on the schedule. Families are told.{p.start ? ` You can only cancel before the break starts on ${fmt(p.start)}.` : ''}
          </p>
          {error ? (
            <p role="alert" className="m-0 text-[13px] font-bold text-danger">{error}</p>
          ) : null}
          <div className="flex flex-wrap gap-ds-2">
            <Button variant="danger" size="md" onClick={cancelBreak} disabled={busy}>
              {busy ? <DsSpinner /> : null}
              Yes, cancel the break
            </Button>
            <Button variant="outline" size="md" onClick={() => { setConfirmCancel(false); setError(null); }} disabled={busy}>
              Keep the break
            </Button>
          </div>
        </div>
      )}

      {open && (
        <div className="mt-ds-3 flex min-w-0 flex-col gap-ds-3 bw-t-hair border-line-soft pt-ds-3">
          {mode !== 'pause' ? (
            <Segmented<Mode>
              label="Change the break"
              options={[
                { id: 'extend', label: 'Extend it' },
                { id: 'resume-early', label: 'Come back sooner' },
              ]}
              value={mode}
              onChange={(m) => {
                setMode(m);
                setEndDate('');
                setError(null);
              }}
            />
          ) : null}

          {/* Every action needs the same notice, including coming back sooner:
              a family charged ahead of schedule has a legitimate grievance. */}
          <p className="m-0 flex items-start gap-ds-2 text-[13px] leading-[18px] text-ink-muted [text-wrap:pretty]">
            <CalendarClock className="mt-[2px] size-4 shrink-0" aria-hidden />
            Families need {state.noticeDays} days&rsquo; notice. Earliest date: {fmt(state.earliestStart)}.
          </p>

          <div className="grid min-w-0 grid-cols-1 gap-ds-2 sm:grid-cols-2">
            {mode === 'pause' && (
              <BreakDateField label="Break starts" value={startDate} min={state.earliestStart} onChange={setStartDate} />
            )}
            <BreakDateField
              label={mode === 'resume-early' ? 'Comes back on' : mode === 'extend' ? 'New end date' : 'Break ends'}
              value={endDate}
              min={mode === 'pause' && startDate ? startDate : state.earliestStart}
              onChange={setEndDate}
            />
          </div>

          {/* An end date is mandatory: a break with no end never auto-resumes,
              the one shape that could leave a class paused indefinitely. */}
          <p className="m-0 text-[13px] leading-[18px] text-ink-muted [text-wrap:pretty]">
            {mode === 'resume-early'
              ? 'Families are told the class is coming back earlier, and cancelled sessions from that day come back.'
              : 'Billing restarts on the end date by itself.'}
          </p>

          {startError || error ? (
            <p role="alert" className="m-0 text-[13px] font-bold text-danger">{startError ?? error}</p>
          ) : missing ? (
            <p className="m-0 text-[13px] font-bold text-ink">{missing}</p>
          ) : null}

          <div className="flex flex-wrap gap-ds-2">
            <Button variant="dark" size="md" onClick={submit} disabled={busy || Boolean(missing) || !!startError}>
              {busy ? <DsSpinner /> : null}
              {mode === 'pause'
                ? state.familyCount > 0
                  ? `Pause and tell ${families}`
                  : 'Schedule the break'
                : mode === 'extend'
                  ? 'Extend and notify'
                  : 'Confirm and notify'}
            </Button>
            <Button variant="outline" size="md" onClick={() => { setOpen(false); setError(null); }}>
              {p.scheduled ? 'Back' : 'Cancel'}
            </Button>
            {canCancel ? (
              <Button
                variant="outline"
                size="md"
                onClick={() => {
                  setOpen(false);
                  setError(null);
                  setNotice(null);
                  setConfirmCancel(true);
                }}
                disabled={busy}
              >
                Cancel break
              </Button>
            ) : null}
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
