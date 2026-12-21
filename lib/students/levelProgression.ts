/**
 * A student's year level moves up on 1 July, the start of the school year (see
 * lib/classes/academicCalendar for the school-year arithmetic, which this
 * shares). Pure: the cron imports it, and so can a screen that wants to say
 * "moves to Form 4 on 1 July".
 *
 * Levels here are the PROFILE's strings ('Form 3', 'Lower 6'), not the
 * FORM_3-style codes classes use. They are the YEAR_LEVELS values written at
 * sign-up.
 *
 *   Form 1 -> Form 2 -> Form 3 -> Form 4 -> Form 5      (the cron moves these)
 *   Form 5 -> Lower 6                                   (the STUDENT decides)
 *   Lower 6 -> Upper 6                                  (the cron moves this)
 *
 * Form 5 is where school ends for most students (CSEC), so it is the one step
 * that is never taken for them. The first time a Form 5 student returns after a
 * 1 July they are asked "Are you entering Form 6?" (StudentLevelCheck,
 * /api/student/level-check). Yes puts them in Lower 6, and from then on the
 * same yearly move carries them to Upper 6. No leaves them in Form 5.
 *
 * What never moves, on purpose: SEA (the primary-school exam year; the step into
 * Form 1 is not tied to 1 July), Upper 6 (the last year), and a level that is
 * empty or anything else. Changing any of this is an edit to CHAINS.
 */

import { currentSchoolYear, schoolYearStart } from '@/lib/classes/academicCalendar';

export { currentSchoolYear, schoolYearStart };

/** Each chain is moved along one rung per 1 July, and stops at its last rung. */
const CHAINS: ReadonlyArray<readonly string[]> = [
  ['Form 1', 'Form 2', 'Form 3', 'Form 4', 'Form 5'],
  ['Lower 6', 'Upper 6'],
];

/** The levels that move up by themselves: every rung of a chain but its last. */
export const STUDENT_PROGRESSING_LEVELS: readonly string[] = CHAINS.flatMap((c) => c.slice(0, -1));

/** The level a student is asked about instead of being moved. */
export const STUDENT_ASKED_LEVEL = 'Form 5';

/** What a yes to "Are you entering Form 6?" makes them. */
export const STUDENT_SIXTH_FORM_ENTRY = 'Lower 6';

export function isStudentProgressingLevel(level: string | null | undefined): boolean {
  return STUDENT_PROGRESSING_LEVELS.includes(level ?? '');
}

/**
 * The level after `years` 1-July boundaries. A level that does not move comes
 * back unchanged. A student whose account missed several years (the job was
 * off) moves several levels at once, stopping at the end of its chain: Form 4
 * never skips past Form 5 into sixth form, since that is the student's call.
 */
export function studentLevelAfter(level: string | null | undefined, years: number): string | null {
  if (!isStudentProgressingLevel(level) || !Number.isInteger(years) || years <= 0) return level ?? null;
  const chain = CHAINS.find((c) => c.includes(level as string))!;
  return chain[Math.min(chain.indexOf(level as string) + years, chain.length - 1)];
}

/** The next level, for "moves to Form 4 on 1 July" copy; null when it does not move. */
export function nextStudentLevel(level: string | null | undefined): string | null {
  return isStudentProgressingLevel(level) ? studentLevelAfter(level, 1) : null;
}
