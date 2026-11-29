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
  const state = Number.isFinite(fromMs) && fromMs > t ? 'scheduled' : 'active';
  return { state, from, until, closedToNewStudents: true };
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
