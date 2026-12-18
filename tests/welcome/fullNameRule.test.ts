import { describe, expect, it } from 'vitest';
import { fullNameMissing, greetingName, namePrefill, seenName } from '@/lib/utils/fullNameRule';

describe('seenName', () => {
  it('is display_name, then full_name, then username', () => {
    expect(seenName({ display_name: 'A B', full_name: 'C D', username: 'e' })).toBe('A B');
    expect(seenName({ display_name: ' ', full_name: 'C D', username: 'e' })).toBe('C D');
    expect(seenName({ display_name: null, full_name: null, username: 'e' })).toBe('e');
  });
});

describe('fullNameMissing', () => {
  it('is missing when empty, the username, or one word', () => {
    expect(fullNameMissing({})).toBe(true);
    expect(fullNameMissing({ username: 'sam99', full_name: 'sam99' })).toBe(true);
    expect(fullNameMissing({ username: 'sam99', full_name: 'SAM99' })).toBe(true);
    expect(fullNameMissing({ username: 'sam99', full_name: 'Samuel' })).toBe(true);
  });
  it('is fine with two or more words', () => {
    expect(fullNameMissing({ username: 'sam99', full_name: 'Samuel Ramdass' })).toBe(false);
  });
  it('judges the name people see, not full_name alone', () => {
    // A good full_name behind a one-word display_name still shows one word.
    expect(fullNameMissing({ username: 'sam99', display_name: 'Sam', full_name: 'Samuel Ramdass' })).toBe(true);
  });
});

describe('namePrefill', () => {
  it('splits a full name of two or more words', () => {
    expect(namePrefill({ full_name: 'Mary Ann Joseph' })).toEqual({ first: 'Mary', last: 'Ann Joseph' });
  });
  it('uses a single real word as the first name', () => {
    expect(namePrefill({ username: 'sam99', full_name: 'Samuel' })).toEqual({ first: 'Samuel', last: '' });
    expect(namePrefill({ username: 'sam99', full_name: null, display_name: 'Sam' })).toEqual({ first: 'Sam', last: '' });
  });
  it('leaves both boxes empty when only the username is on file', () => {
    expect(namePrefill({ username: 'sam99', full_name: 'sam99' })).toEqual({ first: '', last: '' });
  });
});

describe('greetingName', () => {
  it('is null for a username', () => {
    expect(greetingName({ username: 'sam99', full_name: 'sam99' })).toBeNull();
    expect(greetingName({ username: 'sam99', full_name: 'Samuel Ramdass' })).toBe('Samuel');
  });
});
