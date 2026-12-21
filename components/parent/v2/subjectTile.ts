/**
 * Deriving a SubjectTile's two letters and colour from a class name.
 *
 * The Figma frames show every class with a coloured two-letter tile (MA, PH,
 * ES, PB, GE). Nothing in the database stores that pair, so it is derived —
 * and the SubjectTile README is explicit that a subject keeps the same colour
 * everywhere it appears, in the parent and student apps alike. That rules out
 * "colour by position in the list", because the same class would change colour
 * as the list reordered. Both the code and the colour are therefore a pure
 * function of the subject text.
 *
 * 13 Dec 2026: the letters are no longer SHOWN anywhere (owner: "remove the
 * two letter icons"). SubjectTile and ClassCover draw a class glyph on the
 * subject colour instead. subjectCode stays exported so existing callers keep
 * compiling; do not render its result in new UI.
 */

import type { SubjectColor } from '@/components/ui';

const COLORS: SubjectColor[] = ['green', 'yellow', 'orange', 'sage'];

/** Qualification prefixes and form suffixes that are not the subject. */
const NOISE =
  /\b(csec|cape|sea|cxc|form|grade|level|class|lessons?|tutoring|online|beginners?)\b/gi;

function subjectWords(raw: string): string[] {
  return raw
    .replace(NOISE, ' ')
    .replace(/[^a-zA-Z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Joining words that never carry a subject's identity. */
const STOP = new Set(['of', 'and', 'the', 'for', 'in', 'to', 'a', 'an', 'y', 'de', 'para']);

/**
 * The words the CODE is built from. Separate from subjectWords on purpose:
 * subjectWords feeds subjectColor, and changing it would recolour subjects
 * people already recognise. This one keeps accented letters ("Español" was
 * "EO" because [^a-zA-Z] split it at the ñ) and drops joining words
 * ("Principles of Business" was "PO").
 */
function codeWords(raw: string, stripNoise: boolean): string[] {
  return (stripNoise ? raw.replace(NOISE, ' ') : raw)
    .replace(/[^\p{L}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w.toLowerCase()));
}

/**
 * @deprecated Not shown in the UI since 13 Dec 2026; see the note at the top.
 * Two uppercase letters for the tile. "CSEC Mathematics FORM 5" -> "MA",
 * "Principles of Business" -> "PB" (two words give one letter each).
 * When the noise words are ALL there is ("SEA", the Secondary Entrance
 * Assessment, is a whole subject; "Form 1 Class"), they are used rather than
 * showing "??".
 */
export function subjectCode(raw: string | null | undefined): string {
  let words = codeWords(raw ?? '', true);
  if (words.length === 0) words = codeWords(raw ?? '', false);
  if (words.length === 0) return '??';
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join('').toLocaleUpperCase();
  return (Array.from(words[0])[0] + Array.from(words[1])[0]).toLocaleUpperCase();
}

/** Stable colour for a subject — same subject, same colour, everywhere. */
export function subjectColor(raw: string | null | undefined): SubjectColor {
  const key = subjectWords(raw ?? '').join('').toLowerCase() || 'x';
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return COLORS[hash % COLORS.length];
}
