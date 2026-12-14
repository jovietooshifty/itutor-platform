/**
 * Small display-text helpers shared by the design-system components.
 */

/**
 * Drops age ranges from a level or class label: "Form 4 (14–15)" -> "Form 4",
 * "CAPE (16–18)" -> "CAPE", "CSEC Maths · 16–18" -> "CSEC Maths". Owners asked
 * (13 Dec 2026) for the level name only on class cards. Only a bracketed
 * range, or a bare range standing alone after a separator, is removed, so a
 * class literally named "Grade 10 Physics" keeps its number.
 */
export function stripAgeRange(text: string): string {
  return text
    // "(14–15)", "(16-18)", "(ages 14–16)", "(14 - 16 yrs)"
    .replace(/\s*\((?:ages?\s*)?\d{1,2}\s*[–—-]\s*\d{1,2}(?:\s*(?:yrs?|years?))?\)/gi, '')
    // " · 16–18" / " - 16–18" at a separator, or a whole label of just "16–18"
    .replace(/(^|\s[·•|,–—-]\s*)(?:ages?\s*)?\d{1,2}\s*[–—-]\s*\d{1,2}(?:\s*(?:yrs?|years?))?(?=\s*(?:[·•|,]|$))/gi, '$1')
    // separators left doubled or dangling by the removal
    .replace(/\s*([·•|,])(?:\s*[·•|,])+\s*/g, ' $1 ')
    .replace(/^\s*[·•|,]\s*|\s*[·•|,]\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
