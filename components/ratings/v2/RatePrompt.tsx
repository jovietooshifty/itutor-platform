'use client';

/**
 * "How is <class> going?" — the one-time nudge to rate a class (owner, 13 Dec
 * 2026). Shown on Home and on the class page when the student comes back
 * AFTER their first class in a group; never while a session of that class is
 * live (the caller decides that and passes `suppressed`). Dismissing it, or
 * rating, hides it for good on this device; the class page's star button and
 * My ratings stay available, and that is also where a rating is edited.
 *
 * The sheet runs the stepped ClassRatingFlow, so stars start empty.
 */

import { useEffect, useState } from 'react';
import { Star, X } from '@phosphor-icons/react';
import { Button } from '@/components/ui';
import { ClassRatingFlow } from './ClassRating';
import { RatingSheet } from './RatingSheet';

const KEY = (groupId: string) => `itutor.ratePrompt.done.${groupId}`;

export function isRatePromptDismissed(groupId: string): boolean {
  try {
    return window.localStorage.getItem(KEY(groupId)) === '1';
  } catch {
    return false;
  }
}

function markDismissed(groupId: string) {
  try {
    window.localStorage.setItem(KEY(groupId), '1');
  } catch {
    /* private mode: it simply shows again next visit */
  }
}

export function RatePrompt({
  groupId,
  className,
  tutorName,
  tutorAvatar,
  suppressed = false,
  onRated,
}: {
  groupId: string;
  className: string;
  tutorName: string;
  tutorAvatar?: string | null;
  /** True while a session of this class is live (or about to start). */
  suppressed?: boolean;
  onRated?: (message: string) => void;
}) {
  // Read after mount: localStorage does not exist on the server.
  const [dismissed, setDismissed] = useState(true);
  const [open, setOpen] = useState(false);
  useEffect(() => setDismissed(isRatePromptDismissed(groupId)), [groupId]);

  const first = tutorName.trim().split(/\s+/)[0] || 'your tutor';
  if ((dismissed || suppressed) && !open) return null;

  const dismiss = () => {
    markDismissed(groupId);
    setDismissed(true);
  };

  return (
    <>
      {!dismissed && !suppressed ? (
        <section className="flex flex-col gap-ds-3 rounded-ds-card bw-bold border-ink bg-surface-card p-ds-card">
          <div className="flex items-start gap-ds-3">
            <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-ds-sm bg-accent-yellow text-ink">
              {tutorAvatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={tutorAvatar} alt="" className="size-full object-cover" />
              ) : (
                <Star size={24} weight="fill" aria-hidden />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="m-0 font-display text-[18px] font-extrabold leading-[22px] text-ink">
                {`How is ${className} going?`}
              </h2>
              <p className="m-0 mt-[2px] text-[14px] text-ink-muted">
                {`Rate ${first} in three quick taps. It helps other students choose.`}
              </p>
            </div>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Not now"
              className="ds-press -mr-ds-2 -mt-ds-2 flex size-11 shrink-0 items-center justify-center rounded-ds-sm border-0 bg-transparent text-ink cursor-pointer"
            >
              <X size={20} weight="bold" aria-hidden />
            </button>
          </div>
          <Button size="lg" block="always" onClick={() => setOpen(true)}>
            {`Rate ${first}`}
          </Button>
        </section>
      ) : null}

      <RatingSheet open={open} onClose={() => setOpen(false)} title={`Rate ${first}`}>
        <p className="m-0 text-[14px] text-ink-muted">{className}</p>
        {open ? (
          <ClassRatingFlow
            groupId={groupId}
            tutorFirstName={first}
            onCancel={() => setOpen(false)}
            onDone={(message) => {
              markDismissed(groupId);
              setDismissed(true);
              setOpen(false);
              onRated?.(message);
            }}
          />
        ) : null}
      </RatingSheet>
    </>
  );
}

export default RatePrompt;
