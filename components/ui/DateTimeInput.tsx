'use client';

/**
 * DateTimeInput — a drop-in for <input type="datetime-local"> whose date part
 * always reads dd/mm/yyyy (see DateInput for why a native field cannot).
 *
 * `value` and the event `onChange` receives are what a native datetime-local
 * gives: "yyyy-mm-ddThh:mm", or "" until BOTH the date and the time are
 * complete. A real datetime-local input is kept, invisible, and written to
 * with a bubbling input event, so call sites keep reading `e.target.value`.
 *
 * The time half is the browser's own time field, so it follows the device's
 * 12 or 24 hour setting.
 */

import { forwardRef, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, InputHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';
import DateInput from '@/components/ui/DateInput';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'defaultValue'> & {
  type?: 'datetime-local';
  value?: string | null;
  defaultValue?: string;
};

const LAYOUT =
  /^(?:[a-z0-9-]+:)*-?(?:m[trblxyse]?|w|min-w|max-w|flex|basis|grow|shrink|self|col|row|order|justify-self)(?:-.+)?$/;

function split(v: string | null | undefined): { date: string; time: string } {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(v ?? '');
  return m ? { date: m[1], time: m[2] } : { date: '', time: '' };
}

const DateTimeInput = forwardRef<HTMLInputElement, Props>(function DateTimeInput(
  {
    value,
    defaultValue,
    onChange,
    min,
    max,
    step: _step,
    type: _type,
    className,
    style,
    name,
    disabled,
    readOnly,
    placeholder,
    ...rest
  },
  ref,
) {
  const controlled = value !== undefined;
  const hiddenRef = useRef<HTMLInputElement>(null);
  const lastEmitted = useRef<string | null>(null);
  const initial = split(controlled ? value : defaultValue);
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [uncontrolled, setUncontrolled] = useState(defaultValue ?? '');
  const full = controlled ? (value ?? '') : uncontrolled;

  // A change made by the parent (not an echo of ours) resets both halves.
  useEffect(() => {
    if (full === lastEmitted.current) return;
    lastEmitted.current = full;
    const s = split(full);
    setDate(s.date);
    setTime(s.time);
  }, [full]);

  const emit = (d: string, t: string) => {
    const next = d && t ? `${d}T${t}` : '';
    lastEmitted.current = next;
    const hidden = hiddenRef.current;
    if (!hidden || hidden.value === next) return;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    set?.call(hidden, next);
    hidden.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const onHiddenChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (!controlled) setUncontrolled(e.target.value);
    onChange?.(e);
  };

  const tokens = (className ?? '').split(/\s+/).filter(Boolean);
  const wrapperClass = tokens.filter((t) => LAYOUT.test(t)).join(' ');
  const inputClass = tokens.filter((t) => !LAYOUT.test(t)).join(' ');

  return (
    <div className={cn('relative flex w-full max-w-full flex-wrap items-stretch gap-2', wrapperClass)}>
      <DateInput
        {...rest}
        ref={ref}
        value={date}
        onChange={(e) => {
          setDate(e.target.value);
          emit(e.target.value, time);
        }}
        min={typeof min === "string" ? min.slice(0, 10) : undefined}
        max={typeof max === "string" ? max.slice(0, 10) : undefined}
        placeholder={placeholder}
        disabled={disabled}
        readOnly={readOnly}
        style={style}
        className={cn(inputClass, 'flex-1 basis-[9.5rem]')}
      />
      <input
        type="time"
        value={time}
        disabled={disabled}
        readOnly={readOnly}
        aria-label="Time"
        onChange={(e) => {
          setTime(e.target.value);
          emit(date, e.target.value);
        }}
        style={style}
        className={cn(inputClass, 'w-[8.5rem] shrink-0')}
      />
      <input
        ref={hiddenRef}
        type="datetime-local"
        tabIndex={-1}
        aria-hidden
        name={name}
        value={full}
        min={min}
        max={max}
        disabled={disabled}
        onChange={onHiddenChange}
        className="pointer-events-none absolute size-0 opacity-0"
      />
    </div>
  );
});

export default DateTimeInput;
export { DateTimeInput };
