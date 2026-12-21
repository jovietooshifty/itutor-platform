'use client';

/**
 * NumberInput — a drop-in for <input type="number"> that can be empty.
 *
 * WHY: a plain controlled number input whose state is coerced with
 * `Number(e.target.value)` turns "" into 0, and React then writes "0" back
 * into the box (it special-cases value 0 on an empty number input). The
 * tutor clears the field, types 400 and gets "0400".
 *
 * HOW: the box keeps its own text. The parent's `value` and `onChange` work
 * exactly as before (onChange still gets the real event and reads
 * `e.target.value`), but:
 *  - clearing the box leaves it empty, even though the parent's handler turned
 *    "" into 0 (or a minimum) — while the box has focus the text is not
 *    overwritten by that coerced value;
 *  - leading zeros are removed as they are typed ("04" -> "4", "0.5" stays);
 *  - on blur the box shows the parent's real value again, so a field left
 *    empty ends up showing what will actually be saved.
 * An outside change to `value` (a +/- button, a reset) still updates the box.
 *
 * Use it anywhere you would write <input type="number" ...>; every prop passes
 * through. Without a `value` prop it is an ordinary uncontrolled input.
 */

import { forwardRef, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FocusEvent, InputHTMLAttributes } from 'react';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { type?: 'number' };

const toText = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

const NumberInput = forwardRef<HTMLInputElement, Props>(function NumberInput(
  { value, onChange, onFocus, onBlur, type: _type, ...rest },
  ref,
) {
  const controlled = value !== undefined;
  const external = toText(value);
  const [text, setText] = useState(external);
  const focused = useRef(false);

  // Follow outside changes to `value`, but never fight the person typing.
  useEffect(() => {
    if (!controlled) return;
    setText((prev) => {
      if (prev === external) return prev;
      if (focused.current) {
        if (prev === '') return prev; // cleared: the parent's 0 / minimum is not shown
        if (external !== '' && Number(prev) === Number(external)) return prev; // "5." vs 5, "05" vs 5
      }
      return external;
    });
  }, [controlled, external]);

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const clean = raw.replace(/^(-?)0+(?=\d)/, '$1');
    if (clean !== raw) {
      // Write through the native setter so React's value tracker still sees a
      // change, and the parent's handler reads the cleaned text.
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (set) set.call(e.target, clean);
    }
    setText(clean);
    onChange?.(e);
  };

  return (
    <input
      {...rest}
      ref={ref}
      type="number"
      value={controlled ? text : undefined}
      onChange={handleChange}
      onFocus={(e: FocusEvent<HTMLInputElement>) => {
        focused.current = true;
        onFocus?.(e);
      }}
      onBlur={(e: FocusEvent<HTMLInputElement>) => {
        focused.current = false;
        if (controlled) setText(external);
        onBlur?.(e);
      }}
    />
  );
});

export default NumberInput;
export { NumberInput };
