import { describe, expect, it } from 'vitest';
import { endTour, nextStopIndex, readTour, resolveStop, saveTourIndex, startTour, stopsFor, tourRunning, TOUR_KEY } from '@/lib/welcome/tour';

function store() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe('welcome tour', () => {
  it('has the spec stops per role', () => {
    expect(stopsFor('tutor').map((s) => s.id)).toEqual(['home', 'create-class', 'class-card', 'messages', 'business', 'feedback', 'verification']);
    expect(stopsFor('student')).toHaveLength(5);
    expect(stopsFor('parent')).toHaveLength(4);
  });

  it('only skips a stop when its own page marker is missing, never for a nav fallback', () => {
    for (const role of ['tutor', 'student', 'parent'] as const) {
      for (const s of stopsFor(role)) {
        if (s.onlyIfTarget) expect(s.targets.every((t) => !t.includes('nav-'))).toBe(true);
        expect(s.targets.length).toBeGreaterThan(0);
      }
    }
  });

  it('words the verification stop for a teacher who was verified before', () => {
    const plain = stopsFor('tutor').find((s) => s.id === 'verification')!;
    const again = stopsFor('tutor', { reverify: true }).find((s) => s.id === 'verification')!;
    expect(plain.title).toContain('get verified');
    expect(again.title).toBe('Your badge is hidden until you verify again');
  });

  it('starts, resumes, and ends', () => {
    const s = store();
    expect(startTour(s, 'student')).toBe('/student/dashboard');
    const st = readTour(s)!;
    expect(st.index).toBe(0);
    saveTourIndex(s, st, 2);
    expect(readTour(s)!.index).toBe(2);
    endTour(s);
    expect(readTour(s)).toBeNull();
  });

  it('ignores a damaged saved state', () => {
    const s = store();
    s.setItem(TOUR_KEY, '{"role":"admin","index":0}');
    expect(readTour(s)).toBeNull();
    s.setItem(TOUR_KEY, 'not json');
    expect(readTour(s)).toBeNull();
  });

  it('knows when it is over', () => {
    const stops = stopsFor('parent');
    expect(nextStopIndex(stops, 0)).toBe(1);
    expect(nextStopIndex(stops, stops.length - 1)).toBeNull();
  });
});

describe('phone stops', () => {
  const stop = (id: string) => stopsFor('tutor').find((x) => x.id === id)!;
  it('opens Profile on a phone for the stops whose rows live there', () => {
    for (const id of ['business', 'feedback', 'verification']) {
      expect(resolveStop(stop(id), true).route).toBe('/tutor/profile');
    }
    expect(resolveStop(stop('business'), true).targets).toEqual(['[data-tour="coupons-row"]']);
    expect(resolveStop(stop('feedback'), true).targets).toEqual(['[data-tour="feedback-row"]']);
  });
  it('spotlights the Classes tab on a phone, so the page never scrolls to a button far down the list', () => {
    expect(resolveStop(stop('create-class'), true).targets).toEqual(['[data-tour="nav-classes"]']);
    expect(resolveStop(stop('create-class'), false).targets[0]).toContain('create-class');
  });
  it('keeps the side-navigation stop on a desktop', () => {
    expect(resolveStop(stop('business'), false).route).toBeNull();
    expect(resolveStop(stop('feedback'), false).targets[0]).toContain('nav-clients');
  });
  it('knows whether a tour is running', () => {
    const st = store();
    expect(tourRunning(st)).toBe(false);
    startTour(st, 'tutor');
    expect(tourRunning(st)).toBe(true);
    endTour(st);
    expect(tourRunning(st)).toBe(false);
  });
});
