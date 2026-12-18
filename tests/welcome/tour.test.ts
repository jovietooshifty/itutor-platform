import { describe, expect, it } from 'vitest';
import { endTour, nextStopIndex, readTour, saveTourIndex, startTour, stopsFor, TOUR_KEY } from '@/lib/welcome/tour';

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
