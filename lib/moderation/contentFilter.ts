/**
 * Word filter for text other people will read (class stream posts and replies).
 * Private and booking messages are checked in the database by the same rules:
 * supabase/migrations/348_message_word_filter.sql. Change the two together.
 *
 * Deliberately short: whole words only, and nothing a biology, literature or
 * history lesson needs. It catches the obvious cases; reporting and blocking
 * cover the rest.
 */
export const BLOCKED_WORDS = new Set([
  'fuck', 'fucks', 'fucked', 'fucker', 'fuckers', 'fucking', 'motherfucker', 'motherfuckers', 'motherfucking',
  'shit', 'shits', 'shitty', 'bullshit',
  'bitch', 'bitches', 'cunt', 'cunts', 'asshole', 'assholes', 'whore', 'whores', 'slut', 'sluts',
  'nigger', 'niggers', 'nigga', 'niggas', 'faggot', 'faggots', 'retard', 'retards',
  'porn', 'porno', 'blowjob', 'handjob',
  'bullerman', 'bullaman',
]);

const PHRASES = [/\bkill\s+yourself\b/, /\bkys\b/, /\bsend\s+(me\s+)?nudes\b/];

// Words are looked up one at a time. Do not join the list into one pattern: the
// production build turned its closing \b into a backspace, so nothing matched.
const hasBlockedWord = (text: string) => (text.match(/\w+/g) ?? []).some((word) => BLOCKED_WORDS.has(word));

// f@ck-style swaps, only between letters so prices and numbers are left alone.
const SWAPS = /(?<=[a-z])[@$!*]+(?=[a-z])/g;
const LOOKALIKE: Record<string, string> = { '@': 'a', $: 's', '!': 'i' };

export const BLOCKED_TEXT_MESSAGE =
  'This has language that is not allowed on iTutor. Please change it and try again.';

export function hasBlockedLanguage(...texts: Array<string | null | undefined>): boolean {
  const text = texts
    .filter(Boolean)
    .join(' ')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u200b-\u200d]/g, '')
    .toLowerCase();
  // A symbol is read as the letter it looks like (sh!t) and as a hidden "u" (f@ck).
  const readings = [
    text.replace(SWAPS, (run) => Array.from(run, (c) => LOOKALIKE[c] ?? 'u').join('')),
    text.replace(SWAPS, (run) => 'u'.repeat(run.length)),
  ];
  return readings.some((t) => hasBlockedWord(t) || PHRASES.some((re) => re.test(t)));
}
