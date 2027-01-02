import { describe, expect, it } from 'vitest';
import { matchesSearch } from '@/lib/matching/exploreSearch';

const tutor = ['Arjun Rambally', 'arjunr', 'CSEC Chemistry', 'CSEC Mathematics', 'Saturday Lab Practice'];

describe('matchesSearch', () => {
  it('finds by tutor name, subject or class name', () => {
    expect(matchesSearch('rambally', tutor)).toBe(true);
    expect(matchesSearch('chemistry', tutor)).toBe(true);
    expect(matchesSearch('lab practice', tutor)).toBe(true);
  });

  it('takes words from different fields', () => {
    expect(matchesSearch('rambally chemistry', tutor)).toBe(true);
  });

  it('needs every word', () => {
    expect(matchesSearch('rambally physics', tutor)).toBe(false);
  });

  it('reads maths as Mathematics', () => {
    expect(matchesSearch('maths', tutor)).toBe(true);
    expect(matchesSearch('math', ['Maths course'])).toBe(true);
  });

  it('ignores case, accents and extra spaces', () => {
    expect(matchesSearch('  FRANCAIS ', ['Cours de français'])).toBe(true);
  });

  it('matches everything when empty, and skips missing fields', () => {
    expect(matchesSearch('   ', [])).toBe(true);
    expect(matchesSearch('ana', [null, undefined, 'Ana'])).toBe(true);
  });
});
