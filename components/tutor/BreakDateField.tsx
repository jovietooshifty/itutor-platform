'use client';

/**
 * A date field for the break forms (Pause class, Pause all classes).
 *
 * Two phone problems with a bare <input type="date"> (owner, 11 Dec 2026):
 * - iOS draws the date text a few pixels high in a fixed-height field. The
 *   value box is given the field's own line height and no padding, so the text
 *   sits on the vertical centre.
 * - An empty date input shows nothing at all on iOS (placeholder is ignored),
 *   so "Break ends" looked like a broken box. A placeholder is drawn over the
 *   empty field instead; taps go straight through it to the input.
 */

import { useId } from 'react';

export function BreakDateField({
  label,
  value,
  min,
  onChange,
  placeholder = 'Choose a date',
  hint,
}: {
  label: string;
  value: string;
  min?: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** A short line under the field. */
  hint?: string | null;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-ds-1">
      <label htmlFor={id} className="text-[13px] font-bold text-ink-muted">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type="date"
          value={value}
          min={min}
          onChange={(e) => onChange(e.target.value)}
          className={[
            'peer block h-11 min-h-[44px] w-full min-w-0 max-w-full appearance-none rounded-ds-sm bw-hair border-border bg-surface-card px-3 py-0 text-[16px] leading-[42px]',
            '[&::-webkit-date-and-time-value]:m-0 [&::-webkit-date-and-time-value]:text-left [&::-webkit-date-and-time-value]:leading-[42px]',
            '[&::-webkit-datetime-edit]:p-0 [&::-webkit-datetime-edit]:leading-[42px]',
            value ? 'text-ink' : 'text-transparent focus:text-ink',
          ].join(' ')}
        />
        {!value ? (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 flex peer-focus:hidden items-center text-[16px] text-ink-muted">
            {placeholder}
          </span>
        ) : null}
      </div>
      {hint ? <span className="text-[12px] leading-4 text-ink-muted">{hint}</span> : null}
    </div>
  );
}

export default BreakDateField;
