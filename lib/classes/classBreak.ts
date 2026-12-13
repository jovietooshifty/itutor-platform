/**
 * Class break ("Pause class") state, derived from the class row. Pure, so the
 * server, the tutor screens and the family listings all agree.
 *
 * Source columns (migration 228 + 281):
 * - groups.enrolment_closed_until — set at announcement to the break's end;
 *   new joins are refused until then (228).
 * - groups.paused_from / paused_until — the break window itself, on the class,
 *   so a class with no paying families still records its pause (281).
 *
 * States:
 * - 'none'      no break, or it has ended
 * - 'scheduled' announced, not started yet (joins already closed)
 * - 'active'    inside the window
 *
 * A break whose START is not recorded (only the end is: a break announced
 * before migration 281, or one on a class with no paying families, whose start
 * only ever lived on their enrolment rows) reads as 'scheduled', never
 * 'active'. Reading it as active made every such class look paused the moment
 * the break was announced, days before it began (Dec 2026). Under-claiming is
 * the safe side: joins stay closed either way, and a class is only ever shown
 * as paused (and its sessions treated as cancelled) once a start is on record
 * and has passed.
 */

export type ClassBreakState = {
  state: 'none' | 'scheduled' | 'active';
  /** The break's first day (ISO), when known. */
  from: string | null;
  /** When the class comes back (ISO). */
  until: string | null;
  /** True while new students cannot join because of the break. */
  closedToNewStudents: boolean;
};

export function classBreakState(
  g: { paused_from?: string | null; paused_until?: string | null; enrolment_closed_until?: string | null } | null | undefined,
  now: Date = new Date()
): ClassBreakState {
  const t = now.getTime();
  const until = g?.paused_until ?? g?.enrolment_closed_until ?? null;
  const untilMs = until ? new Date(until).getTime() : NaN;
  if (!until || !Number.isFinite(untilMs) || untilMs <= t) {
    return { state: 'none', from: null, until: null, closedToNewStudents: false };
  }
  const from = g?.paused_from ?? null;
  const fromMs = from ? new Date(from).getTime() : NaN;
  const started = Number.isFinite(fromMs) && fromMs <= t;
  return { state: started ? 'active' : 'scheduled', from, until, closedToNewStudents: true };
}

/** "12 Dec", in Trinidad time. */
export function breakDateLabel(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'America/Port_of_Spain' });
  } catch {
    return iso;
  }
}

/** The line families see on a listing for a class on a break. */
export const PAUSED_LISTING_LINE = 'Paused, not taking new students';
