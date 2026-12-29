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
  /** The chips on TO02, by their label ("Mathematics", "English A"...). */
  subjects: string[];
  /** The level chips on TO02: SEA, Form 1 to 3, CSEC, CAPE. */
  levels: string[];
  formats: TeachFormat[];
  occupation: TeachOccupation | null;
}

export const TEACH_SUBJECT_CHIPS = [
  'Mathematics',
  'English A',
  'Economics',
  'Geography',
  'Biology',
  'Chemistry',
  'Physics',
  'Spanish',
  'Principles of Business',
  'Accounts',
] as const;

export const TEACH_LEVEL_CHIPS = ['SEA', 'Form 1 to 3', 'CSEC', 'CAPE'] as const;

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

/**
 * Where a (subject chip, exam level) pair lives in the teacher subject list
 * (TUTOR_SUBJECT_LIST), when it exists. The chips are short names; the list
 * carries the exam in the label.
 */
const SUBJECT_BY_LEVEL: Record<string, Partial<Record<'SEA' | 'CSEC' | 'CAPE', string>>> = {
  Mathematics: { SEA: 'SEA Mathematics', CSEC: 'CSEC Mathematics', CAPE: 'CAPE Pure Mathematics' },
  'English A': { SEA: 'SEA English', CSEC: 'CSEC English A' },
  Economics: { CSEC: 'CSEC Economics', CAPE: 'CAPE Economics' },
  Geography: { CSEC: 'CSEC Geography', CAPE: 'CAPE Geography' },
  Biology: { CSEC: 'CSEC Biology', CAPE: 'CAPE Biology' },
  Chemistry: { CSEC: 'CSEC Chemistry', CAPE: 'CAPE Chemistry' },
  Physics: { CSEC: 'CSEC Physics', CAPE: 'CAPE Physics' },
  Spanish: { CSEC: 'CSEC Spanish' },
  'Principles of Business': { CSEC: 'CSEC Principles of Business' },
  Accounts: { CSEC: 'CSEC Principles of Accounts', CAPE: 'CAPE Accounting' },
};

/** The teacher profile step's subject labels and level values for an intake. */
export function intakeToProfile(intake: TeachIntake): { subjects: string[]; levels: string[] } {
  const exams = intake.levels.filter((l): l is 'SEA' | 'CSEC' | 'CAPE' => l === 'SEA' || l === 'CSEC' || l === 'CAPE');
  const subjects = new Set<string>();
  for (const chip of intake.subjects) {
    for (const exam of exams) {
      const label = SUBJECT_BY_LEVEL[chip]?.[exam];
      if (label) subjects.add(label);
    }
  }
  // "Form 1 to 3" has no subjects in the list: it is a level only.
  const levels = intake.levels.includes('Form 1 to 3') ? ['form-1', 'form-2', 'form-3'] : [];
  return { subjects: Array.from(subjects), levels };
}
