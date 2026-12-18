/**
 * Is a person's name on file good enough to show families and tutors?
 *
 * ONE RULE, shared by the Welcome back plan and the site-wide name audit, so the
 * flow asks for a name exactly when the site would otherwise show a bad one.
 *
 * It judges THE NAME PEOPLE SEE, not full_name alone. The site shows display_name
 * first, then full_name, then username (lib/utils/displayName.ts), so a profile
 * with a good full_name and a one-word display_name still shows one word.
 *
 * A name is missing when what people see is empty, equal to the username, or a
 * single word.
 */

export interface NameFields {
  username?: string | null;
  display_name?: string | null;
  full_name?: string | null;
}

const clean = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const words = (s: string): string[] => (s ? s.split(' ') : []);

/** What the site shows for this person: display_name, then full_name, then username. */
export function seenName(p: NameFields): string {
  return clean(p.display_name) || clean(p.full_name) || clean(p.username);
}

/** True when the name people see is empty, the username, or one word. */
export function fullNameMissing(p: NameFields): boolean {
  const seen = seenName(p);
  if (!seen) return true;
  const username = clean(p.username);
  if (username && seen.toLowerCase() === username.toLowerCase()) return true;
  return words(seen).length < 2;
}

export interface NamePrefill {
  first: string;
  last: string;
}

/**
 * What to put in the first and last name boxes.
 *
 *   full_name holds two or more words  -> split it, the user only confirms
 *   a single real word on file         -> it is the first name, only the last is asked
 *   nothing usable (or just a username)-> both boxes empty
 */
export function namePrefill(p: NameFields): NamePrefill {
  const username = clean(p.username).toLowerCase();
  const full = words(clean(p.full_name));
  if (full.length >= 2) return { first: full[0], last: full.slice(1).join(' ') };

  const single = [clean(p.full_name), clean(p.display_name)].find(
    (n) => n && words(n).length === 1 && n.toLowerCase() !== username
  );
  return { first: single ?? '', last: '' };
}

/** The first name to greet someone with, or null when only a username is on file. */
export function greetingName(p: NameFields): string | null {
  const username = clean(p.username).toLowerCase();
  const seen = seenName(p);
  if (!seen || seen.toLowerCase() === username) return null;
  return words(seen)[0] ?? null;
}
