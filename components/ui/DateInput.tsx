'use client';

/**
 * DateInput — a drop-in for <input type="date"> that always reads dd/mm/yyyy.
 *
 * WHY: a native date input draws itself in the browser's own locale (a US
 * browser shows mm/dd/yyyy) and ignores the page's `lang`. There is no
 * attribute that changes it, so the visible field here is a text box.
 *
 * HOW: `value` and the event `onChange` receives are exactly what a native
 * date input gives — an ISO "yyyy-mm-dd" string (or "") in `e.target.value`.
 * That is done with a real <input type="date"> that is kept, invisible, under
 * the field: typing a complete, real date in the text box writes it into that
 * input and fires its change event, and the calendar button opens its picker.
 * So no call site has to change what it does with the value.
 *
 * Typing: digits only; the slashes go in by themselves ("25122026" ->
 * "25/12/2026"). An incomplete or impossible date reads as "" to the parent,
 * the same as an unfinished native date.
 *
 * Layout classes (width, margin, flex) go on the wrapper, everything else on the
 * visible box, so a field keeps the size and look it had.
 */

import { forwardRef, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, InputHTMLAttributes } from 'react';
import { Calendar } from 'lucide-react';
import { cn } from '@/lib/utils';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'defaultValue'> & {
  type?: 'date';
  value?: string | null;
  defaultValue?: string;
};

const LAYOUT =
  /^(?:[a-z0-9-]+:)*-?(?:m[trblxyse]?|w|min-w|max-w|flex|basis|grow|shrink|self|col|row|order|justify-self)(?:-.+)?$/;

/** "2026-12-25" -> "25/12/2026". Anything else -> "". */
function isoToDisplay(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Digits typed so far -> "dd", "dd/mm", "dd/mm/yyyy". */
function maskDigits(digits: string): string {
  const d = digits.slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

/** "25/12/2026" -> "2026-12-25" when it is a real calendar date, else "". */
function displayToIso(text: string): string {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (!m) return '';
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1) return '';
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > last) return '';
  return `${m[3]}-${m[2]}-${m[1]}`;
}

const DateInput = forwardRef<HTMLInputElement, Props>(function DateInput(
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
  // What this component last wrote into the hidden input, so the effect below
  // can tell its own echo from a change made by the parent.
  const lastEmitted = useRef<string | null>(null);
  const [text, setText] = useState(isoToDisplay(controlled ? value : defaultValue));
  const [uncontrolledIso, setUncontrolledIso] = useState(defaultValue ?? '');
  const iso = controlled ? (value ?? '') : uncontrolledIso;

  useEffect(() => {
    if (iso === lastEmitted.current) return;
    lastEmitted.current = iso;
    setText(isoToDisplay(iso));
  }, [iso]);

  const emit = (next: string) => {
    lastEmitted.current = next;
    const hidden = hiddenRef.current;
    if (!hidden) return;
    if (hidden.value === next) return;
    // Native setter: React's own value tracker must still see a change.
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    set?.call(hidden, next);
    hidden.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const onType = (e: ChangeEvent<HTMLInputElement>) => {
    const masked = maskDigits(e.target.value.replace(/\D/g, ''));
    setText(masked);
    emit(displayToIso(masked));
  };

  // The hidden input's real change event: from emit() above, or from a date
  // picked in the calendar. Either way the parent gets an ISO value.
  const onHiddenChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (!controlled) setUncontrolledIso(e.target.value);
    onChange?.(e);
  };

  const openPicker = () => {
    const h = hiddenRef.current;
    if (!h || disabled || readOnly) return;
    try {
      if (typeof h.showPicker === 'function') h.showPicker();
      else h.focus();
    } catch {
      h.focus();
    }
  };

  const tokens = (className ?? '').split(/\s+/).filter(Boolean);
  const wrapperClass = tokens.filter((t) => LAYOUT.test(t)).join(' ');
  const inputClass = tokens.filter((t) => !LAYOUT.test(t)).join(' ');

  return (
    <div className={cn('relative inline-block max-w-full align-middle', wrapperClass)}>
      <input
        {...rest}
        ref={ref}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={10}
        placeholder={placeholder ?? 'dd/mm/yyyy'}
        pattern="\d{2}/\d{2}/\d{4}"
        title="Date as dd/mm/yyyy"
        value={text}
        disabled={disabled}
        readOnly={readOnly}
        onChange={onType}
        style={style}
        className={cn(inputClass, 'w-full min-w-0 pr-10')}
      />
      <input
        ref={hiddenRef}
        type="date"
        tabIndex={-1}
        aria-hidden
        name={name}
        value={iso}
        min={min}
        max={max}
        disabled={disabled}
        onChange={onHiddenChange}
        className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
      />
      <button
        type="button"
        onClick={openPicker}
        disabled={disabled || readOnly}
        aria-label="Pick a date"
        className="absolute right-0 top-0 grid h-full min-h-[40px] w-10 place-items-center text-ink-muted disabled:opacity-45"
      >
        <Calendar className="size-[18px]" aria-hidden />
      </button>
    </div>
  );
});

export default DateInput;
export { DateInput };
