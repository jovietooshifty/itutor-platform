'use client';

import { useEffect, useState } from 'react';
import { Button, NewUiShell, Tag } from '@/components/ui';
import { StarPicker } from '@/components/ratings/v2/ClassRating';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';

type Props = {
  sessionId: string;
  tutorName: string;
  scheduledStartAt: string;
  scheduledEndAt: string;
  redirectTo: string;
};

export default function StudentSessionRatingForm({
  sessionId,
  tutorName,
  scheduledStartAt,
  scheduledEndAt,
  redirectTo,
}: Props) {
  const [stars, setStars] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formattedTime, setFormattedTime] = useState<string>('');

  function formatTimeNoSeconds(d: Date) {
    // No seconds, and collapse ":00" to just "10 AM" / "12 PM"
    if (d.getMinutes() === 0) {
      return new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: true }).format(d);
    }
    return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
  }

  useEffect(() => {
    // Avoid server/client hydration mismatch by formatting only in the browser.
    const start = new Date(scheduledStartAt);
    const end = new Date(scheduledEndAt);
    const datePart = new Intl.DateTimeFormat('en-US', {
      month: 'numeric',
      day: 'numeric',
      year: 'numeric',
    }).format(start);
    setFormattedTime(`${datePart}, ${formatTimeNoSeconds(start)} – ${formatTimeNoSeconds(end)}`);
  }, [scheduledStartAt, scheduledEndAt]);

  useEffect(() => {
    // Prevent back navigation from escaping; middleware enforces server-side.
    window.history.pushState(null, '', window.location.href);
    const onPopState = () => {
      window.history.pushState(null, '', window.location.href);
    };
    window.addEventListener('popstate', onPopState);

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);

  async function onSubmit() {
    if (!stars || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/feedback/student', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          stars,
          comment: comment.trim() ? comment.trim() : null,
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data?.error || 'Failed to submit rating.');
        setSubmitting(false);
        return;
      }

      window.location.href = redirectTo;
    } catch {
      setError('Failed to submit rating.');
      setSubmitting(false);
    }
  }

  if (isNewUiEnabled()) {
    const initials =
      tutorName
        .split(/\s+/)
        .map((w) => w[0])
        .filter(Boolean)
        .slice(0, 2)
        .join('')
        .toUpperCase() || '?';
    return (
      <NewUiShell items={[]} nav={false} header={false}>
        <div className="flex flex-col gap-ds-4 pt-ds-4">
          <div className="flex flex-col gap-ds-2">
            <span className="self-start">
              <Tag tone="outline">How did it go?</Tag>
            </span>
            <h1 className="m-0 font-display text-[28px] font-black leading-[32px] text-ink">Rate your session</h1>
            <p className="m-0 font-body text-[15px] text-ink-muted">
              Please leave a rating to continue using iTutor.
            </p>
          </div>

          <div className="flex min-w-0 items-center gap-ds-3 rounded-ds-card bg-surface-card bw-hair border-border p-ds-card">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-ds-sm bg-ink font-display text-[16px] font-black text-brand">
              {initials}
            </span>
            <div className="flex min-w-0 flex-col">
              <span className="truncate font-body text-[16px] font-extrabold text-ink">{tutorName}</span>
              <span className="font-body text-[14px] text-ink-muted" suppressHydrationWarning>
                {formattedTime || 'Loading…'}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-ds-1">
            <span className="font-body text-[15px] font-extrabold text-ink">
              Your rating <span className="font-bold text-ink-muted">(required)</span>
            </span>
            <StarPicker label="Your rating" value={stars ?? 0} onChange={setStars} />
          </div>

          <label className="flex flex-col gap-ds-1">
            <span className="font-body text-[15px] font-extrabold text-ink">
              Written feedback <span className="font-bold text-ink-muted">(optional)</span>
            </span>
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={4}
              maxLength={2000}
              placeholder="Share anything that would help your tutor improve"
              className="min-h-[104px] w-full resize-y rounded-ds-sm bw-hair border-border-strong bg-surface-card p-[12px] font-body text-[16px] text-ink placeholder:text-[#757575]"
            />
          </label>

          {error ? (
            <p role="alert" className="m-0 font-body text-[14px] font-bold text-danger">
              {error}
            </p>
          ) : null}

          <Button variant="primary" size="lg" block disabled={!stars || submitting} onClick={() => void onSubmit()}>
            {submitting ? 'Submitting…' : 'Submit rating'}
          </Button>
        </div>
      </NewUiShell>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-xl bg-white rounded-2xl shadow-xl border border-gray-200 p-6 sm:p-8">
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Rate your session</h1>
        <p className="mt-2 text-gray-600">
          Please leave a rating to continue using iTutor.
        </p>

        <div className="mt-6 rounded-xl bg-gray-50 border border-gray-200 p-4">
          <p className="text-sm text-gray-500">Tutor</p>
          <p className="text-lg font-semibold text-gray-900">{tutorName}</p>

          <p className="mt-3 text-sm text-gray-500">Session time</p>
          <p className="text-gray-800" suppressHydrationWarning>
            {formattedTime || 'Loading…'}
          </p>
        </div>

        <div className="mt-6">
          <p className="text-sm font-semibold text-gray-900">Star rating (required)</p>
          <div className="mt-2 flex items-center gap-2">
            {[1, 2, 3, 4, 5].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStars(s)}
                className={`text-3xl leading-none transition-colors ${
                  (stars ?? 0) >= s ? 'text-yellow-400' : 'text-gray-300 hover:text-gray-400'
                }`}
                aria-label={`${s} star${s === 1 ? '' : 's'}`}
              >
                ★
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6">
          <label className="block text-sm font-semibold text-gray-900">
            Written feedback (optional)
          </label>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={4}
            className="mt-2 w-full rounded-xl border border-gray-300 px-4 py-3 text-gray-900 focus:outline-none focus:ring-2 focus:ring-itutor-green focus:border-itutor-green"
            placeholder="Share anything that would help your tutor improve (optional)"
          />
        </div>

        {error ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        ) : null}

        <button
          type="button"
          onClick={onSubmit}
          disabled={!stars || submitting}
          className={`mt-6 w-full rounded-xl px-4 py-3 font-semibold text-white transition-all ${
            !stars || submitting
              ? 'bg-gray-300 cursor-not-allowed'
              : 'bg-itutor-green hover:bg-itutor-green/90'
          }`}
        >
          {submitting ? 'Submitting…' : 'Submit rating'}
        </button>
      </div>
    </div>
  );
}

