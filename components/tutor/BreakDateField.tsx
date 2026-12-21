'use client';

/**
 * A date field for the break forms (Pause class, Pause all classes).
 *
 * Uses DateInput, so the date always reads dd/mm/yyyy and an empty field shows that
 * as its placeholder (a bare native date input drew its text a few pixels high on
 * iOS and showed nothing at all when empty — owner, 11 Dec 2026).
 */

import DateInput from '@/components/ui/DateInput';
import { useId } from 'react';

export function BreakDateField({
  label,
  value,
  min,
  onChange,
  placeholder = 'dd/mm/yyyy',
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
      <DateInput
        id={id}
        value={value}
        min={min}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="block h-11 min-h-[44px] w-full min-w-0 max-w-full rounded-ds-sm bw-hair border-border bg-surface-card px-3 py-0 text-[16px] text-ink"
      />
      {hint ? <span className="text-[12px] leading-4 text-ink-muted">{hint}</span> : null}
    </div>
  );
}

export default BreakDateField;
