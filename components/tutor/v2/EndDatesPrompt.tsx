'use client';

/**
 * The Home card that asks a tutor to give their older classes an end date.
 *
 * It replaces meeting the form in the middle of the Welcome back tour (EndDateGate
 * stands aside while a tour runs, so the tutor sees their classes). The card waits
 * until the tour is over, then appears here once, with a button to the form.
 * Classes created since migration 200 always have an end date, so it only ever
 * shows for older ones and disappears for good when the list is empty.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card } from '@/components/ui';
import { TOUR_ENDED_EVENT, tourRunning } from '@/lib/welcome/tour';

export default function EndDatesPrompt({ className }: { className?: string }) {
  const router = useRouter();
  const [count, setCount] = useState(0);
  const [touring, setTouring] = useState(true);

  useEffect(() => {
    const sync = () => setTouring(tourRunning(window.sessionStorage));
    sync();
    window.addEventListener(TOUR_ENDED_EVENT, sync);
    return () => window.removeEventListener(TOUR_ENDED_EVENT, sync);
  }, []);

  useEffect(() => {
    let live = true;
    fetch('/api/tutor/classes/end-dates', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (live && d && Array.isArray(d.classes)) setCount(d.classes.length);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  if (touring || count === 0) return null;
  return (
    <Card
      tone="alert"
      eyebrow="Needs your attention"
      title="Add end dates to your classes"
      body={`${count === 1 ? 'One class needs' : `${count} classes need`} a date it finishes, so students stop being billed once it ends. You need this to keep managing classes and payouts.`}
      className={className}
    >
      <Button variant="primary" size="md" className="mt-ds-2 self-start" onClick={() => router.push('/tutor/classes')}>
        Add end dates
      </Button>
    </Card>
  );
}
