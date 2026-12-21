'use client';

/**
 * "Are you entering Form 6?" — shown to a Form 5 student the first time they
 * come back after a 1 July. Every other year level moves up by itself
 * (/api/cron/progress-student-levels); Form 5 is where school ends for most
 * students, so this one is a question. See lib/students/levelProgression.
 *
 * Mounted by StudentV2Shell, so it appears on whichever screen they open first.
 * Closing the sheet without answering asks again on the next visit; either
 * answer is remembered until the next 1 July. Renders nothing for everyone who
 * is not being asked, and when the check cannot run (migration 341 missing).
 */

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui';
import { Sheet } from '@/components/parent/v2/Sheet';

const PROFILE_CACHE_KEY = 'itutor_profile_cache';

export function StudentLevelCheck() {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<null | boolean>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/student/level-check', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : { ask: false }))
      .then((d) => {
        if (!cancelled && d?.ask === true) setOpen(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function answer(enteringForm6: boolean) {
    setSaving(enteringForm6);
    setError(null);
    try {
      const res = await fetch('/api/student/level-check', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enteringForm6 }),
      });
      // 409 means it was already answered elsewhere; nothing more to ask.
      if (!res.ok && res.status !== 409) throw new Error('Could not save that. Try again.');
      if (enteringForm6) {
        // The signed-in profile is cached in the browser; drop it so the new
        // level shows everywhere instead of Form 5 until the next refresh.
        try {
          localStorage.removeItem(PROFILE_CACHE_KEY);
        } catch {
          /* ignore */
        }
        window.location.reload();
        return;
      }
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save that. Try again.');
    } finally {
      setSaving(null);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={() => (saving === null ? setOpen(false) : undefined)}
      title="Are you entering Form 6?"
      footer={
        <div className="flex flex-col gap-2">
          <Button variant="primary" block="always" disabled={saving !== null} onClick={() => answer(true)}>
            {saving === true ? 'Saving…' : <>Yes, I&apos;m entering Form 6</>}
          </Button>
          <Button variant="outline" block="always" disabled={saving !== null} onClick={() => answer(false)}>
            {saving === false ? 'Saving…' : <>No, I&apos;m not</>}
          </Button>
        </div>
      }
    >
      <p className="text-sm text-ink-muted">
        A new school year has started. If you&apos;re moving up to Form 6 we&apos;ll set you to Lower 6, and
        you&apos;ll move to Upper 6 on your own next year. If not, you stay in Form 5.
      </p>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {error}
        </p>
      ) : null}
    </Sheet>
  );
}
