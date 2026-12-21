'use client';

/**
 * The Home card that points a tutor to the classes that still need an end date.
 *
 * The date itself is entered inside each class (ClassEndDateCard), one class at a time;
 * this card only names the classes and links to them. It waits until the Welcome back
 * tour is over so it is not on screen while the tour points at Home. Classes made since
 * migration 200 always have an end date, so it only shows for older ones and goes away
 * once every class has one.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card } from '@/components/ui';
import { TOUR_ENDED_EVENT, tourRunning } from '@/lib/welcome/tour';

type Pending = { id: string; name: string };

export default function EndDatesPrompt({ className }: { className?: string }) {
  const router = useRouter();
  const [classes, setClasses] = useState<Pending[]>([]);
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
        if (live && d && Array.isArray(d.classes)) setClasses(d.classes);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  if (touring || classes.length === 0) return null;
  const one = classes.length === 1;
  return (
    <Card
      tone="alert"
      eyebrow="Needs your attention"
      title={one ? `Add an end date to ${classes[0].name}` : `${classes.length} classes need an end date`}
      body="Students are billed until a class has a date it finishes. Open the class to set it."
      className={className}
    >
      <div className="mt-ds-2 flex flex-wrap gap-ds-2">
        {classes.slice(0, 3).map((c) => (
          <Button key={c.id} variant="primary" size="md" onClick={() => router.push(`/tutor/classes/${c.id}`)}>
            {one ? 'Open class' : c.name}
          </Button>
        ))}
      </div>
    </Card>
  );
}
