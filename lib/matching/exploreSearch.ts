/**
 * The Explore search box, for both tabs: tutor name, subject and class name.
 */

/** Lower case, no accents, and "maths" read as "math" so it finds Mathematics. */
function searchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\bmaths\b/g, 'math');
}

/**
 * True when every word typed is found in one of the fields, so "chemistry
 * rambally" finds that tutor's chemistry class. An empty search matches all.
 */
export function matchesSearch(query: string, fields: Array<string | null | undefined>): boolean {
  const words = searchText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = searchText(fields.filter(Boolean).join(' '));
  return words.every((word) => haystack.includes(word));
}
