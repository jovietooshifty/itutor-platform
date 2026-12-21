/**
 * The minimum a class name must have: at least 3 letters (any alphabet), so a
 * class can't be called "n" or "12" (owner, Dec 2026: a live class was named
 * "n"). Used by the create and edit forms and by the API routes that write
 * groups.name, so the rule is the same everywhere. The upper bound stays
 * NAME_MAX_LENGTH (lib/utils/nameLimits).
 */

export const CLASS_NAME_MIN_LETTERS = 3;

export const CLASS_NAME_MIN_MESSAGE = `Give the class a name with at least ${CLASS_NAME_MIN_LETTERS} letters, like “Form 4 Maths”.`;

/** Letters only (Unicode), so digits, spaces and punctuation don't count. */
export function classNameLetterCount(name: string | null | undefined): number {
  // Built with the constructor: the project targets ES2017, where TypeScript
  // refuses the /u flag in a regex literal.
  return (String(name ?? '').match(new RegExp('\\p{L}', 'gu')) ?? []).length;
}

/** null when the name is fine, otherwise the message to show. */
export function classNameError(name: string | null | undefined): string | null {
  return classNameLetterCount(name) >= CLASS_NAME_MIN_LETTERS ? null : CLASS_NAME_MIN_MESSAGE;
}
