/**
 * The teacher path's questions (Figma TO02 "What do you teach?" and TO03 "How do
 * you want to teach?") come BEFORE the account exists, so their answers wait on
 * the device until sign-up, where the teacher profile step is prefilled from
 * them. Nothing is sent to the server by these screens.
 *
 * What is carried over, and what is not:
 *  - subjects + levels   prefill the profile step (e.g. "CSEC Economics")
 *  - how you teach       KEPT ON THE DEVICE ONLY. iTutor has no profile field
 *                        for "group classes / 1:1" or "what do you do now", so
 *                        there is nowhere to store them yet. They are asked
 *                        because the design asks, and read back by the screens
 *                        so Back keeps the choice.
 */

import { TEACH_INTAKE_KEY } from '@/lib/native/entry';

export type TeachFormat = 'group' | 'one-to-one';
export type TeachOccupation = 'secondary-teacher' | 'private-tutor' | 'university-student' | 'other';

export interface TeachIntake {
  /** The subjects typed on TO02, by their full label ("CSEC Mathematics"...). */
  subjects: string[];
  /** TEACH_LOWER_SCHOOL when ticked on TO02. Other levels follow from the subjects. */
  levels: string[];
  formats: TeachFormat[];
  occupation: TeachOccupation | null;
}

export const TEACH_LOWER_SCHOOL = 'Form 1 to 3';

export const EMPTY_INTAKE: TeachIntake = { subjects: [], levels: [], formats: [], occupation: null };

export function readTeachIntake(): TeachIntake {
  if (typeof window === 'undefined') return EMPTY_INTAKE;
  try {
    const raw = window.sessionStorage.getItem(TEACH_INTAKE_KEY);
    if (!raw) return EMPTY_INTAKE;
    const v = JSON.parse(raw) as Partial<TeachIntake>;
    return {
      subjects: Array.isArray(v.subjects) ? v.subjects.filter((s) => typeof s === 'string') : [],
      levels: Array.isArray(v.levels) ? v.levels.filter((s) => typeof s === 'string') : [],
      formats: Array.isArray(v.formats) ? (v.formats.filter((s) => s === 'group' || s === 'one-to-one') as TeachFormat[]) : [],
      occupation: typeof v.occupation === 'string' ? (v.occupation as TeachOccupation) : null,
    };
  } catch {
    return EMPTY_INTAKE;
  }
}

export function writeTeachIntake(patch: Partial<TeachIntake>): TeachIntake {
  const next = { ...readTeachIntake(), ...patch };
  try {
    window.sessionStorage.setItem(TEACH_INTAKE_KEY, JSON.stringify(next));
  } catch {
    /* private mode: the profile step simply starts empty */
  }
  return next;
}

export function clearTeachIntake(): void {
  try {
    window.sessionStorage.removeItem(TEACH_INTAKE_KEY);
  } catch {
    /* nothing to clear */
  }
}

/** The teacher profile step's subject labels and level values for an intake. */
export function intakeToProfile(intake: TeachIntake): { subjects: string[]; levels: string[] } {
  // Anything without its exam in the name matches no subject and could not be saved.
  const subjects = intake.subjects.filter((s) => /^(SEA|CSEC|CAPE) /.test(s));
  // "Form 1 to 3" has no subjects in the list: it is a level only.
  const levels = intake.levels.includes(TEACH_LOWER_SCHOOL) ? ['form-1', 'form-2', 'form-3'] : [];
  return { subjects, levels };
}
