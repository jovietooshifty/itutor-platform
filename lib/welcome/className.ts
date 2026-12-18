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

/** "Form 4 Maths with Sam": level and subject of the class, then the tutor's first name. */
export function suggestClassName({
  firstName,
  subject,
  level,
}: {
  firstName?: string | null;
  subject?: string | null;
  level?: string | null;
}): string {
  const first = (firstName ?? '').trim().split(/\s+/)[0] ?? '';
  const topic = [level?.trim(), subject?.trim()].filter(Boolean).join(' ');
  const name = topic ? (first ? `${topic} with ${first}` : topic) : first ? `${first}’s class` : 'My class';
  return name.slice(0, NAME_MAX_LENGTH);
}
