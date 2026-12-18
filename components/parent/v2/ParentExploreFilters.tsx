'use client';

/**
 * ParentExploreFilters — the sheet behind Explore's "Filters" button.
 *
 * PROVISIONAL VISUALS — NOT FRAME-VERIFIED. The Explore frames show the
 * Filters BUTTON but no sheet, so there is no design for what opens. The
 * alternative was a button that does nothing, which is worse. This is built
 * from the design system's own primitives and should be reconciled against a
 * frame when one exists.
 *
 * The CONTENT is not invented: these are exactly the filters the marketplace
 * already applies (price, rating, days, time of day, location), rendered from
 * whatever groups the caller passes. The component knows nothing about
 * marketplace types -- it takes a list of groups and reports toggles back by
 * id. That keeps the catalogue's vocabulary in one place and keeps this file
 * type-checked, which it would not be if it reached into the `@ts-nocheck`
 * marketplace module for its types.
 */

import { useEffect, useRef, useState } from 'react';
import { X } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { DsPortal } from '@/components/ui/DsPortal';
import { Button } from '@/components/ui/Button';

export interface ExploreFilterOption {
  value: string;
  label: string;
  selected: boolean;
}

export interface ExploreFilterGroup {
  id: string;
  label: string;
  /** Multi-select groups (days, time of day) render as toggles that stack. */
  multi: boolean;
  options: ExploreFilterOption[];
  /**
   * 'select' draws one native dropdown instead of chips: for a long list (the
   * schools tutors teach at) where a wall of chips would bury the other filters.
   * The option with value '' is the "any" choice.
   * 'search' is the same list as a type-to-filter box: type part of a name and the matching
   * options show underneath, tap one to pick it. For the same long list, when typing is
   * quicker than scrolling.
   */
  kind?: 'chips' | 'select' | 'search';
}

export interface ParentExploreFiltersProps {
  open: boolean;
  groups: ExploreFilterGroup[];
  onToggle: (groupId: string, value: string) => void;
  onClear: () => void;
  onClose: () => void;
  /** Live count of what the current selection leaves, for the apply button. */
  resultCount: number;
  resultNoun: string;
  anyApplied: boolean;
}

/** "class" pluralises to "classes", not "classs". */
function plural(n: number, noun: string): string {
  if (n === 1) return noun;
  return /(s|x|z|ch|sh)$/i.test(noun) ? noun + 'es' : noun + 's';
}

/** Type to filter a long list of options; tap one to pick it. Empty and blurred = "any". */
function SearchGroup({
  group,
  onPick,
}: {
  group: ExploreFilterGroup;
  onPick: (value: string) => void;
}) {
  const selected = group.options.find((o) => o.selected && o.value !== '');
  const [text, setText] = useState(selected?.label ?? '');
  const [focused, setFocused] = useState(false);
  // A pick made elsewhere (or Clear all) changes the selection: follow it. Typing over a pick also
  // clears it, and then the box must keep what was typed, so an emptied pick only resets the box
  // while it still shows the old name.
  const lastLabel = useRef(selected?.label ?? '');
  useEffect(() => {
    const label = selected?.label ?? '';
    if (label) setText(label);
    else setText((t) => (t === lastLabel.current ? '' : t));
    lastLabel.current = label;
  }, [selected?.value, selected?.label]);

  const q = text.trim().toLowerCase();
  const real = group.options.filter((o) => o.value !== '');
  const matches = (q && q !== selected?.label.toLowerCase() ? real.filter((o) => o.label.toLowerCase().includes(q)) : real).slice(0, 8);
  const open = focused && !(selected && q === selected.label.toLowerCase());

  return (
    <div className="flex flex-col gap-ds-2">
      <div className="relative">
        <input
          type="text"
          role="combobox"
          aria-label={group.label}
          aria-expanded={open}
          aria-controls={`${group.id}-results`}
          autoComplete="off"
          value={text}
          placeholder="Any school. Type to search"
          onChange={(e) => {
            setText(e.target.value);
            if (selected) onPick('');
          }}
          onFocus={() => setFocused(true)}
          // Let a tap on a result land before the list closes.
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          className={cn(
            'min-h-[44px] w-full rounded-ds-sm bw-hair border-border bg-surface-card pl-ds-3 pr-[44px]',
            'font-body text-[16px] text-ink placeholder:text-ink-muted',
            'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink'
          )}
        />
        {text ? (
          <button
            type="button"
            aria-label={`Clear ${group.label.toLowerCase()}`}
            onClick={() => {
              setText('');
              onPick('');
            }}
            className="absolute right-0 top-0 flex size-11 cursor-pointer items-center justify-center border-0 bg-transparent text-ink-muted"
          >
            <X size={16} weight="bold" aria-hidden />
          </button>
        ) : null}
      </div>
      {open ? (
        <ul
          id={`${group.id}-results`}
          role="listbox"
          className="max-h-[220px] overflow-y-auto overscroll-contain rounded-ds-sm bw-hair border-border bg-surface-card"
        >
          {matches.length === 0 ? (
            <li className="px-ds-3 py-ds-3 text-[14px] text-ink-muted">No school matches &ldquo;{text.trim()}&rdquo;.</li>
          ) : (
            matches.map((o) => (
              <li
                key={o.value}
                role="option"
                aria-selected={o.selected}
                // onMouseDown, not onClick: the input's blur would close the list first.
                onMouseDown={(e) => {
                  e.preventDefault();
                  setText(o.label);
                  setFocused(false);
                  onPick(o.value);
                }}
                className="min-h-[44px] cursor-pointer px-ds-3 py-ds-2 text-[15px] leading-5 text-ink bw-t-hair border-line-soft first:border-t-0 hover:bg-surface-sunken"
              >
                {o.label}
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}

export function ParentExploreFilters({
  open,
  groups,
  onToggle,
  onClear,
  onClose,
  resultCount,
  resultNoun,
  anyApplied,
}: ParentExploreFiltersProps) {
  // Escape closes. Registered only while open so the page keeps its own key
  // handling the rest of the time.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // The page behind must not scroll while the sheet is up. Restores whatever
  // was there before rather than assuming '' -- a modal may already have set it.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  // Swipe down on the handle / title row to dismiss (phones), as in ./Sheet: the panel follows the
  // finger; past 90px, or a quick flick, it closes, otherwise it springs back.
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ y: number; t: number } | null>(null);
  const onDragStart = (e: React.TouchEvent) => {
    drag.current = { y: e.touches[0].clientY, t: Date.now() };
    setDragging(true);
  };
  const onDragMove = (e: React.TouchEvent) => {
    if (!drag.current) return;
    setDragY(Math.max(0, e.touches[0].clientY - drag.current.y));
  };
  const onDragEnd = () => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    const fast = d ? dragY / Math.max(1, Date.now() - d.t) > 0.6 : false;
    const close = dragY > 90 || (fast && dragY > 30);
    setDragY(0);
    if (close) onClose();
  };

  if (!open) return null;

  return (
    <DsPortal>
      <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-ds-8">
        <button
          type="button"
          aria-label="Close filters"
          onClick={onClose}
          // Full-screen fixed scrim, as in ./Sheet: an absolute one stopped
          // under the status bar and left a bright strip on phones.
          className="fixed inset-x-0 cursor-default touch-none border-0 bg-ink/40"
          style={{
            top: 'calc(-1 * env(safe-area-inset-top, 0px) - 1px)',
            bottom: 'calc(-1 * env(safe-area-inset-bottom, 0px) - 1px)',
            minHeight: 'calc(100lvh + env(safe-area-inset-top, 0px) + env(safe-area-inset-bottom, 0px) + 2px)',
          }}
        />

        <div
          role="dialog"
          aria-modal="true"
          aria-label="Filters"
          style={dragY || dragging ? { transform: `translateY(${dragY}px)`, transition: dragging ? 'none' : 'transform 180ms ease-out' } : undefined}
          className={cn(
            'relative flex max-h-[90dvh] w-full max-w-[430px] flex-col md:max-w-[520px]',
            'rounded-t-ds-card md:rounded-ds-card bw-hair border-border bg-surface-card'
          )}
        >
          {/* The handle and title row are the drag zone: touch-none keeps the page from scrolling
              under the finger. The X is the visible way out; Escape and the scrim also close. */}
          <div
            className="touch-none md:touch-auto"
            onTouchStart={onDragStart}
            onTouchMove={onDragMove}
            onTouchEnd={onDragEnd}
            onTouchCancel={onDragEnd}
          >
            <span className="mx-auto mt-ds-2 block h-[4px] w-[36px] shrink-0 rounded-ds-full bg-line-soft md:hidden" aria-hidden />
            <div className="flex items-center justify-between gap-ds-3 bw-b-hair border-line-soft py-ds-2 pl-ds-card pr-ds-2">
              <h2 className="m-0 font-display text-[20px] font-extrabold text-ink">Filters</h2>
              <div className="flex items-center gap-ds-1">
                {anyApplied ? (
                  <button
                    type="button"
                    onClick={onClear}
                    className="min-h-[44px] px-ds-2 font-body text-[13px] font-extrabold text-brand-edge underline cursor-pointer border-0 bg-transparent"
                  >
                    Clear all
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close filters"
                  className="ds-press flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-ds-sm border-0 bg-transparent text-ink"
                >
                  <X size={20} weight="bold" aria-hidden />
                </button>
              </div>
            </div>
          </div>

          {/* No visible scrollbar (owner, 14 Nov): it still scrolls by touch, wheel
              and keyboard on a short screen, without the grey track. */}
          <div className="scrollbar-hide flex flex-col gap-ds-4 overflow-y-auto overscroll-contain px-ds-card py-ds-4">
            {groups.map((group) => (
              <section key={group.id} className="flex flex-col gap-ds-2">
                <h3 className="font-body text-[13px] font-extrabold uppercase tracking-[0.55px] text-ink-muted">
                  {group.label}
                </h3>
                {group.kind === 'search' ? (
                  <SearchGroup group={group} onPick={(value) => onToggle(group.id, value)} />
                ) : group.kind === 'select' ? (
                  <select
                    aria-label={group.label}
                    value={group.options.find((o) => o.selected)?.value ?? ''}
                    onChange={(e) => onToggle(group.id, e.target.value)}
                    className={cn(
                      'min-h-[44px] w-full rounded-ds-sm bw-hair border-border bg-surface-card px-ds-3',
                      'font-body text-[15px] text-ink cursor-pointer',
                      'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink'
                    )}
                  >
                    {group.options.map((option) => (
                      <option key={group.id + ':' + option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : (
                <div className="flex flex-wrap gap-ds-2">
                  {group.options.map((option) => (
                    <button
                      key={group.id + ':' + option.value}
                      type="button"
                      aria-pressed={option.selected}
                      onClick={() => onToggle(group.id, option.value)}
                      className={cn(
                        'rounded-ds-full bw-hair px-ds-3 py-[7px] cursor-pointer',
                        'font-body text-[13px] font-extrabold whitespace-nowrap',
                        'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink',
                        option.selected
                          ? 'bg-ink border-ink text-on-ink'
                          : 'bg-surface-card border-border text-ink'
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                )}
              </section>
            ))}
          </div>

          <div className="bw-t-hair border-line-soft p-ds-card">
            <Button onClick={onClose} block="always">
              {`Show ${resultCount} ${plural(resultCount, resultNoun)}`}
            </Button>
          </div>
        </div>
      </div>
    </DsPortal>
  );
}

export default ParentExploreFilters;
