/**
 * Class naming for the Welcome back "give your class a name" screen.
 *
 * The site-wide rule (lib/classes/classNameRule) only asks for 3 letters, so "CCC"
 * passes it. This screen is the one place a tutor is asked to REPLACE a name that was
 * too short, so it holds a stricter line: at least 5 letters, at least 3 different
 * ones, and not the old name again. It is not applied anywhere else.
 */

import { classNameError } from '@/lib/classes/classNameRule';
import { NAME_MAX_LENGTH } from '@/lib/utils/nameLimits';

export const WELCOME_CLASS_NAME_MESSAGE = 'Use a name families will understand, like “Form 4 Maths with Sam”.';

const letters = (s: string) => Array.from(s.toLowerCase()).filter((c) => c.toLowerCase() !== c.toUpperCase());

/** null when the name will do, otherwise the message to show. */
export function welcomeClassNameError(name: string, oldName?: string | null): string | null {
  const base = classNameError(name);
  if (base) return base;
  const ls = letters(name);
  if (ls.length < 5 || new Set(ls).size < 3) return WELCOME_CLASS_NAME_MESSAGE;
  if (oldName && name.trim().toLowerCase() === oldName.trim().toLowerCase()) return 'Pick a new name. This is the one we asked you to change.';
  return null;
}

const levelCode = (raw?: string | null): string => {
  const t = (raw ?? '').trim().toUpperCase();
  const m = t.match(/FORM[\s_]*([1-6])/);
  if (m) return `FORM_${m[1]}`;
  if (/^SEA\b/.test(t)) return 'SEA';
  if (/^CAPE\b/.test(t)) return 'CAPE';
  return '';
};

/**
 * "CSEC Mathematics Form 4 with Smith": the same shape the Create a class form suggests
 * (TutorClassNewV2): the exam, the subject, the form level, then the tutor's last name.
 * Without a subject it falls back to the level, then to the tutor's name.
 */
export function suggestClassName({
  fullName,
  subject,
  level,
}: {
  fullName?: string | null;
  subject?: string | null;
  level?: string | null;
}): string {
  const words = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  const last = words.length > 1 ? words[words.length - 1] : words[0] ?? '';
  const code = levelCode(level);
  const exam = code === 'FORM_4' || code === 'FORM_5' ? 'CSEC' : code === 'CAPE' || code === 'SEA' ? code : null;
  const form = code.startsWith('FORM_') ? `Form ${code.slice(5)}` : '';
  const sub = (subject ?? '').trim();
  if (!sub && !code) return last ? `${last}’s class` : 'My class';
  const hasExam = /^(CSEC|CAPE|SEA)\b/.test(sub);
  const base = [exam && !hasExam ? exam : null, sub || (code === 'CAPE' || code === 'SEA' ? null : 'Class'), form || null]
    .filter(Boolean)
    .join(' ');
  return (last ? `${base} with ${last}` : base).slice(0, NAME_MAX_LENGTH);
}
