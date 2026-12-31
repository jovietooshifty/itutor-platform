/**
 * Word filter for text other people will read (class stream posts and replies).
 *
 * Deliberately short: whole words only, and nothing a biology, literature or
 * history lesson needs. It catches the obvious cases; reporting and blocking
 * cover the rest.
 */
const BLOCKED = [
  'fuck', 'fucks', 'fucked', 'fucker', 'fuckers', 'fucking', 'motherfucker', 'motherfuckers', 'motherfucking',
  'shit', 'shits', 'shitty', 'bullshit',
  'bitch', 'bitches', 'cunt', 'cunts', 'asshole', 'assholes', 'whore', 'whores', 'slut', 'sluts',
  'nigger', 'niggers', 'nigga', 'niggas', 'faggot', 'faggots', 'retard', 'retards',
  'porn', 'porno', 'blowjob', 'handjob',
  'bullerman', 'bullaman',
];

const PHRASES = [/\bkill\s+yourself\b/, /\bkys\b/, /\bsend\s+(me\s+)?nudes\b/];

const BLOCKED_RE = new RegExp(`\\b(${BLOCKED.join('|')})\\b`);

export const BLOCKED_TEXT_MESSAGE =
  'This has language that is not allowed on iTutor. Please change it and try again.';

export function hasBlockedLanguage(...texts: Array<string | null | undefined>): boolean {
  const text = texts
    .filter(Boolean)
    .join(' ')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u200b-\u200d]/g, '')
    .toLowerCase()
    // f@ck-style swaps, only between letters so prices and numbers are left alone.
    .replace(/(?<=[a-z])[@$!](?=[a-z])/g, (c) => (c === '@' ? 'a' : c === '$' ? 's' : 'i'));
  return BLOCKED_RE.test(text) || PHRASES.some((re) => re.test(text));
}
