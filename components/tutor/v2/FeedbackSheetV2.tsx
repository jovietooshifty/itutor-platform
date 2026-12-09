'use client';

/**
 * FeedbackSheetV2 — give feedback, new UI. Same contract as the old
 * FeedbackComposer (same props, same POST /api/feedback), drawn as a design-
 * system sheet and cut down to what a tutor can answer at a glance:
 *
 *   1. how many sessions they attended  (a report, not a form — nothing to tap)
 *   2. did they take part?              (four chips, required)
 *   3. anything to add?                 (one optional field)
 *
 * No explanatory paragraphs: if a screen needs one, the screen is wrong. The
 * rules the old composer taught in prose are enforced by what is not offered —
 * attendance is frozen server-side (migration 222) and there are no homework
 * fields because iTutor tracks none.
 */

import { useEffect, useState } from 'react';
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

export default function FeedbackSheetV2({
  student,
  onClose,
  onSent,
}: {
  student: ComposerStudent;
  onClose: () => void;
  onSent: (message: string) => void;
}) {
  const [participation, setParticipation] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A new student gets a clean sheet.
  useEffect(() => {
    setParticipation(null);
    setNote('');
    setError(null);
  }, [student.id]);

  const first = student.name.split(' ')[0];
  const recipients = student.parentName ? `${student.parentName} and ${first}` : first;

  const submit = async () => {
    if (!participation || saving) return;
    setSaving(true);
    setError(null);
    try {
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

  return (
    <Sheet
      open
      onClose={onClose}
      title={`Feedback for ${first}`}
      footer={
        <Button variant="primary" size="lg" disabled={!participation || saving} onClick={() => void submit()}>
          {saving ? 'Sending…' : 'Send feedback'}
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-ds-2">
        {student.attendance ? (
          <Tag tone="outline">Attendance {student.attendance.label}</Tag>
        ) : (
          <Tag tone="outline">No sessions yet</Tag>
        )}
        {student.openRequest ? (
          <Tag tone="brand">Asked by {student.openRequest.by === 'parent' ? 'parent' : 'student'}</Tag>
        ) : null}
      </div>

      <fieldset className="m-0 flex flex-col gap-ds-2 border-0 p-0">
        <legend className="mb-ds-2 p-0 text-[15px] font-extrabold text-ink">Did {first} take part?</legend>
        <div role="radiogroup" aria-label={`Did ${first} take part?`} className="flex flex-wrap gap-ds-2">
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
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={4000}
          rows={4}
          className="w-full resize-none rounded-ds-btn bw-hair border-border bg-surface-card p-ds-3 font-body text-[15px] text-ink outline-none focus:border-ink"
        />
      </label>

      {error ? (
        <p role="alert" className="m-0 rounded-ds-card bw-hair border-danger bg-danger-soft p-ds-3 text-[14px] font-bold text-ink">
          {error}
        </p>
      ) : null}
    </Sheet>
  );
}
