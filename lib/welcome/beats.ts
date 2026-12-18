/**
 * The four beats of the Welcome back animation (spec, Phase 1), as plain data so the
 * timing can be tested without a browser. The component only plays them.
 *
 *   1 Arrive   0.0 to 1.2 s   the iTutor mark
 *   2 Greet    1.2 to 2.8 s   "Welcome back, {first name}"
 *   3 Tease    2.8 to 4.5 s   "A lot has changed since you've been gone"
 *   4 Invite   4.5 s on       the "Show me" button, until tapped
 */

export type BeatId = 'arrive' | 'greet' | 'tease' | 'invite';

export const BEATS: { id: BeatId; startMs: number }[] = [
  { id: 'arrive', startMs: 0 },
  { id: 'greet', startMs: 1200 },
  { id: 'tease', startMs: 2800 },
  { id: 'invite', startMs: 4500 },
];

export const LAST_BEAT: BeatId = 'invite';

/** Which beat is showing after `ms` of playing. */
export function beatAt(ms: number): BeatId {
  let current: BeatId = BEATS[0].id;
  for (const b of BEATS) if (ms >= b.startMs) current = b.id;
  return current;
}

/** Wait until the next beat starts, or null on the last one (it waits for a tap). */
export function msUntilNextBeat(current: BeatId, elapsedMs: number): number | null {
  const i = BEATS.findIndex((b) => b.id === current);
  const next = BEATS[i + 1];
  return next ? Math.max(next.startMs - elapsedMs, 0) : null;
}

/** "Welcome back, Asha", or just "Welcome back" when there is no usable first name. */
export function greetingText(firstName: string | null | undefined): string {
  const n = (firstName ?? '').trim();
  return n ? `Welcome back, ${n}` : 'Welcome back';
}
