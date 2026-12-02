/**
 * Initials for an avatar fallback: "Kavita Ramdass" -> "KR", "Jo" -> "J".
 *
 * One helper for every new-UI avatar, because the copies it replaced each broke
 * on real names (break-ui, 2 Dec 2026):
 *   - `name[0]` / `charAt(0)` takes HALF of an emoji ("🌟 Kavita" rendered "\ud83c",
 *     a broken glyph). Words are scanned for their first letter or digit instead,
 *     so emoji and punctuation are skipped.
 *   - The title strip only knew "Ms." with a full stop, so "Dr Anil Maharaj" gave "DA".
 *
 * `max` = 1 for a single-letter tile. Returns '' when the name has no letters,
 * so the caller can choose its own placeholder.
 */

const TITLE = /^(mr|mrs|ms|miss|mx|dr|prof|sir|rev)\.?$/i;
const LETTER = /[\p{L}\p{N}]/u;

export function initials(name: string | null | undefined, max = 2): string {
  // Words that carry at least one letter or digit; a bare emoji is not a word.
  const words = (name ?? '')
    .trim()
    .split(/\s+/)
    .filter((w) => Array.from(w).some((ch) => LETTER.test(ch)));
  // Skip a leading title only when a real name follows it ("Dr" alone stays "D").
  const start = words.length > 1 && TITLE.test(words[0]) ? 1 : 0;
  return words
    .slice(start, start + max)
    .map((w) => Array.from(w).find((ch) => LETTER.test(ch))!)
    .join('')
    .toLocaleUpperCase();
}
