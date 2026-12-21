/**
 * Validation for the answers the Welcome back flow saves. Pure, no database: the
 * route calls these and tests/welcome/answers.test.ts pins them.
 *
 * Regexes with Unicode property escapes are built with the constructor, as in
 * lib/classes/classNameRule.ts: the project targets ES2017, where the literal form
 * is refused.
 */

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const fail = <T>(error: string): Parsed<T> => ({ ok: false, error });

const squash = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max + 1) : '';

const HAS_LETTER = new RegExp('\\p{L}', 'u');
// Letters (any alphabet), combining marks, spaces, hyphens, apostrophes and full stops.
const NAME_CHARS = new RegExp("^[\\p{L}\\p{M} .'\\u2019-]+$", 'u');

export const NAME_PART_MAX = 60;

function namePart(raw: unknown, label: string): Parsed<string> {
  const v = squash(raw, NAME_PART_MAX);
  if (!v) return fail(`Add your ${label}.`);
  if (v.length > NAME_PART_MAX) return fail(`Your ${label} is too long.`);
  if (!HAS_LETTER.test(v) || !NAME_CHARS.test(v)) return fail(`Use letters only in your ${label}.`);
  return { ok: true, value: v };
}

/** { first, last } -> the one name saved to both full_name and display_name. */
export function parseFullName(input: unknown): Parsed<{ full_name: string }> {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const first = namePart(o.first, 'first name');
  if (!first.ok) return first;
  const last = namePart(o.last, 'last name');
  if (!last.ok) return last;
  return { ok: true, value: { full_name: `${first.value} ${last.value}` } };
}

/**
 * { phone }. Needs a country code, so a leading +, then 7 to 15 digits (the sign-up
 * range). Spaces, dashes, dots and brackets are allowed as typed and dropped when
 * saved, so the stored value is "+18685551234".
 */
export function parsePhone(input: unknown): Parsed<{ phone_number: string }> {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const raw = typeof o.phone === 'string' ? o.phone.trim() : '';
  if (!raw) return fail('Add your phone number.');
  if (!raw.startsWith('+')) return fail('Start with your country code, like +1 868 555 1234.');
  if (!/^\+[\d\s\-().]+$/.test(raw)) return fail('Use digits only, with a + at the start.');
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return fail('That number looks too short or too long.');
  return { ok: true, value: { phone_number: `+${digits}` } };
}

/** The values the sign-up year picker offers (components/auth/useSignupFlow.ts YEAR_LEVELS). */
export const WELCOME_YEAR_LEVELS = ['SEA', 'Form 1', 'Form 2', 'Form 3', 'Form 4', 'Form 5', 'Lower 6', 'Upper 6'] as const;

export function parseYearLevel(input: unknown): Parsed<{ form_level: string }> {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const v = typeof o.yearLevel === 'string' ? o.yearLevel : '';
  return (WELCOME_YEAR_LEVELS as readonly string[]).includes(v)
    ? { ok: true, value: { form_level: v } }
    : fail('Choose your year level.');
}

/** Shape only; the route checks the code exists in the countries table. */
export function parseCountry(input: unknown): Parsed<{ country: string }> {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const v = typeof o.country === 'string' ? o.country.trim().toUpperCase() : '';
  return /^[A-Z]{2}$/.test(v) ? { ok: true, value: { country: v } } : fail('Choose your country.');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** { institutionId }: a school picked from the list. The route reads its name from the table. */
export function parseSchoolId(input: unknown): Parsed<{ institutionId: string }> {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const v = typeof o.institutionId === 'string' ? o.institutionId.trim() : '';
  return UUID.test(v) ? { ok: true, value: { institutionId: v } } : fail('Pick your school from the list.');
}
