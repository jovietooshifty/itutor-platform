'use client';

/**
 * FeedbackSheetV2 — give feedback, new UI. Same contract as the old
 * FeedbackComposer (same props, same POST /api/feedback), drawn as a design-
 * system sheet, in two steps (owner, 13 Dec 2026):
 *
 *   STEP 1  "Does <name> participate in class?"  (four chips, required)
 *           "Anything to add?"                    (one optional field)
 *           → Next
 *   STEP 2  "This is <name>'s attendance recorded through iTutor" — one row
 *           per finished session, from the student's own Join clicks, each
 *           correctable (Present / Late / Absent)
 *           → Send feedback
 *
 * Corrections are saved through POST /api/tutor/feedback/attendance BEFORE the
 * feedback POST, because /api/feedback freezes the attendance snapshot at send
 * time (migration 222): sending first would freeze the uncorrected record.
 *
 * KEYBOARD (T26). Step 1 has no pinned footer: the Next button sits in the
 * flow under the notes box, so it can never cover the field, and focusing the
 * box scrolls it into the middle of the visible area once the keyboard has
 * finished opening (the Sheet already sizes itself to the visual viewport).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Sheet } from '@/components/parent/v2/Sheet';
import { Button, Tag } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { ComposerStudent } from '@/components/tutor/FeedbackComposer';

export type { ComposerStudent };

/** Values are the API's (PARTICIPATION_VALUES); labels are short enough to need no help text. */
const PARTICIPATION = [
  { value: 'yes', label: 'Yes' },
  { value: 'occasionally', label: 'Sometimes' },
  { value: 'not_often', label: 'Not often' },
  { value: 'never_recall', label: 'Never that I recall' },
] as const;

type Mark = 'attended' | 'late' | 'absent';
const MARKS: { value: Mark; label: string }[] = [
  { value: 'attended', label: 'Present' },
  { value: 'late', label: 'Late' },
  { value: 'absent', label: 'Absent' },
];

type AttendanceRow = {
  occurrenceType: 'session' | 'group_occurrence';
  occurrenceId: string;
  classId: string | null;
  className: string;
  startsAt: string;
  outcome: Mark | 'cancelled' | 'excluded';
  lateMinutes: number | null;
  editable: boolean;
  corrected: boolean;
};

const keyOf = (r: Pick<AttendanceRow, 'occurrenceType' | 'occurrenceId'>) => `${r.occurrenceType}:${r.occurrenceId}`;

const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString('en-TT', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'America/Port_of_Spain',
  });

/** Rows shown before "Show all": a month of weekly classes, roughly. */
const FIRST_ROWS = 8;

export default function FeedbackSheetV2({
  student,
  classId,
  onClose,
  onSent,
}: {
  student: ComposerStudent;
  /** Narrow the attendance step to one class (a group id, or '1:1'). Omit for all of them. */
  classId?: string | null;
  onClose: () => void;
  onSent: (message: string) => void;
}) {
  const [step, setStep] = useState<1 | 2>(1);
  const [participation, setParticipation] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [rows, setRows] = useState<AttendanceRow[] | null>(null);
  const [rowsFailed, setRowsFailed] = useState(false);
  const [edits, setEdits] = useState<Record<string, Mark>>({});
  const [showAll, setShowAll] = useState(false);

  const noteRef = useRef<HTMLTextAreaElement | null>(null);

  // A new student gets a clean sheet.
  useEffect(() => {
    setStep(1);
    setParticipation(null);
    setNote('');
    setError(null);
    setRows(null);
    setRowsFailed(false);
    setEdits({});
    setShowAll(false);
  }, [student.id]);

  const first = student.name.split(' ')[0] || student.name;
  const recipients = student.parentName ? `${student.parentName} and ${first}` : first;

  const loadRows = useCallback(async () => {
    setRowsFailed(false);
    try {
      const qs = new URLSearchParams({ studentId: student.id });
      if (classId && classId !== 'all') qs.set('classId', classId);
      const res = await fetch(`/api/tutor/feedback/attendance?${qs.toString()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setRowsFailed(true);
        return;
      }
      setRows((json.rows ?? []) as AttendanceRow[]);
    } catch {
      setRowsFailed(true);
    }
  }, [student.id, classId]);

  // Fetch the attendance while the tutor is still on step 1, so Next is instant.
  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  // Keep the notes box in view while the keyboard opens (T26). The visual
  // viewport resizes in steps on iOS, so re-centre on each resize while focused.
  const centreNote = useCallback(() => {
    const el = noteRef.current;
    if (!el || document.activeElement !== el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, []);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return;
    vv.addEventListener('resize', centreNote);
    return () => vv.removeEventListener('resize', centreNote);
  }, [centreNote]);

  const submit = async () => {
    if (!participation || saving) return;
    setSaving(true);
    setError(null);
    try {
      // 1. Corrections first, so the snapshot the feedback freezes includes them.
      const marks = Object.entries(edits).map(([key, status]) => {
        const [occurrenceType, occurrenceId] = key.split(':');
        return { occurrenceType, occurrenceId, status };
      });
      if (marks.length > 0) {
        const res = await fetch('/api/tutor/feedback/attendance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ studentId: student.id, marks }),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          setError(j.error ?? 'Could not save the attendance changes. Nothing was sent.');
          return;
        }
      }

      // 2. The feedback itself.
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          childId: student.id,
          requestId: student.openRequest?.id ?? null,
          participation,
          attendanceNote: null,
          sections: [{ key: 'performance', label: 'Performance', body: note }],
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.message ?? json.error ?? 'Could not send that.');
        return;
      }
      onSent(`Feedback sent to ${recipients}.`);
    } catch {
      setError('Could not send that.');
    } finally {
      setSaving(false);
    }
  };

  const valueOf = (r: AttendanceRow): Mark | null => {
    const edited = edits[keyOf(r)];
    if (edited) return edited;
    return r.outcome === 'attended' || r.outcome === 'late' || r.outcome === 'absent' ? r.outcome : null;
  };

  const setMark = (r: AttendanceRow, m: Mark) => {
    setEdits((prev) => {
      const next = { ...prev };
      const original = r.outcome === 'attended' || r.outcome === 'late' || r.outcome === 'absent' ? r.outcome : null;
      if (m === original) delete next[keyOf(r)];
      else next[keyOf(r)] = m;
      return next;
    });
  };

  const changed = Object.keys(edits).length;
  const multiClass = rows ? new Set(rows.map((r) => r.classId)).size > 1 : false;
  const visibleRows = rows ? (showAll ? rows : rows.slice(0, FIRST_ROWS)) : [];

  const errorBox = error ? (
    <p role="alert" className="m-0 rounded-ds-card bw-hair border-danger bg-danger-soft p-ds-3 text-[14px] font-bold text-ink">
      {error}
    </p>
  ) : null;

  if (step === 1) {
    return (
      <Sheet open onClose={onClose} title={`Feedback for ${first}`}>
        {student.openRequest ? (
          <div className="flex flex-wrap items-center gap-ds-2">
            <Tag tone="brand">Asked by {student.openRequest.by === 'parent' ? 'parent' : 'student'}</Tag>
          </div>
        ) : null}

        <fieldset className="m-0 flex flex-col gap-ds-2 border-0 p-0">
          <legend className="mb-ds-2 p-0 text-[15px] font-extrabold text-ink">Does {first} participate in class?</legend>
          <div role="radiogroup" aria-label={`Does ${first} participate in class?`} className="flex flex-wrap gap-ds-2">
            {PARTICIPATION.map((o) => {
              const on = participation === o.value;
              return (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setParticipation(o.value)}
                  className={cn(
                    'ds-press inline-flex min-h-[44px] items-center rounded-full bw-hair px-ds-4 font-body text-[14px] font-extrabold cursor-pointer',
                    on ? 'border-ink bg-ink text-on-ink' : 'border-border bg-surface-card text-ink'
                  )}
                >
                  {o.label}
                </button>
              );
            })}
          </div>
        </fieldset>

        <label className="flex flex-col gap-ds-2">
          <span className="text-[15px] font-extrabold text-ink">
            Anything to add? <span className="font-bold text-ink-muted">Optional</span>
          </span>
          <textarea
            ref={noteRef}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onFocus={() => {
              // After the keyboard has had time to open; the resize listener
              // above catches the later steps.
              window.setTimeout(centreNote, 320);
            }}
            maxLength={4000}
            rows={4}
            // 16px: anything smaller makes iOS zoom the page on focus.
            className="w-full resize-none rounded-ds-btn bw-hair border-border bg-surface-card p-ds-3 font-body text-[16px] text-ink outline-none focus:border-ink"
          />
        </label>

        {errorBox}

        {/* In the flow, not pinned: a pinned button sat over this field with the keyboard up. */}
        <Button variant="primary" size="lg" className="w-full" disabled={!participation} onClick={() => setStep(2)}>
          Next
        </Button>
      </Sheet>
    );
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={`Feedback for ${first}`}
      footer={
        <>
          <Button variant="outline" size="lg" disabled={saving} onClick={() => setStep(1)}>
            Back
          </Button>
          <Button variant="primary" size="lg" disabled={!participation || saving} onClick={() => void submit()}>
            {saving ? 'Sending…' : 'Send feedback'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-[2px]">
        <h3 className="m-0 text-[16px] font-extrabold leading-[22px] text-ink">This is {first}&apos;s attendance recorded through iTutor</h3>
        <p className="m-0 text-[13px] leading-[18px] text-ink-muted">
          {student.attendance ? `Attendance · ${student.attendance.label}. ` : ''}Change a row if it is wrong.
        </p>
      </div>

      {rowsFailed ? (
        <div className="flex items-center gap-ds-3 rounded-ds-sm bg-surface-sunken p-ds-3">
          <span className="min-w-0 flex-1 text-[14px] font-bold text-ink">Attendance didn&apos;t load</span>
          <Button variant="outline" size="sm" onClick={() => void loadRows()}>
            Try again
          </Button>
        </div>
      ) : rows === null ? (
        <div aria-busy className="flex flex-col gap-ds-2">
          <div className="h-[76px] animate-pulse rounded-ds-sm bg-surface-sunken" />
          <div className="h-[76px] animate-pulse rounded-ds-sm bg-surface-sunken" />
        </div>
      ) : rows.length === 0 ? (
        <p className="m-0 rounded-ds-sm bg-surface-sunken p-ds-3 text-[14px] font-bold text-ink">No sessions yet</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-ds-2 p-0">
          {visibleRows.map((r) => {
            const value = valueOf(r);
            const isEdited = Boolean(edits[keyOf(r)]);
            return (
              <li key={keyOf(r)} className="flex flex-col gap-ds-2 rounded-ds-sm bw-hair border-line-soft bg-surface-card p-ds-3">
                <div className="flex items-baseline justify-between gap-ds-2">
                  <span className="min-w-0 truncate text-[14px] font-extrabold text-ink">
                    {dayLabel(r.startsAt)}
                    {multiClass ? <span className="font-bold text-ink-muted"> · {r.className}</span> : null}
                  </span>
                  {isEdited ? (
                    <span className="shrink-0 text-[12px] font-extrabold text-ink">Changed</span>
                  ) : r.corrected ? (
                    <span className="shrink-0 text-[12px] font-bold text-ink-muted">Marked by you</span>
                  ) : r.outcome === 'excluded' ? (
                    <span className="shrink-0 text-[12px] font-bold text-ink-muted">Not counted</span>
                  ) : null}
                </div>
                {r.editable ? (
                  <div role="radiogroup" aria-label={`Attendance on ${dayLabel(r.startsAt)}`} className="grid grid-cols-3 gap-ds-2">
                    {MARKS.map((m) => {
                      const on = value === m.value;
                      return (
                        <button
                          key={m.value}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => setMark(r, m.value)}
                          className={cn(
                            'ds-press min-h-[44px] rounded-ds-btn bw-hair font-body text-[14px] font-extrabold cursor-pointer',
                            on ? 'border-ink bg-ink text-on-ink' : 'border-border bg-surface-card text-ink'
                          )}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <Tag tone="outline" className="self-start">
                    Cancelled
                  </Tag>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {rows && rows.length > FIRST_ROWS && !showAll ? (
        <Button variant="outline" size="md" className="w-full" onClick={() => setShowAll(true)}>
          Show all {rows.length}
        </Button>
      ) : null}

      {changed > 0 ? (
        <p className="m-0 text-[13px] font-bold text-ink-muted">
          {changed === 1 ? '1 change' : `${changed} changes`} will be saved when you send.
        </p>
      ) : null}

      {errorBox}
    </Sheet>
  );
}
