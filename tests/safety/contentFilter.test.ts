import { describe, expect, it } from 'vitest';
import { hasBlockedLanguage } from '@/lib/moderation/contentFilter';

describe('class stream word filter', () => {
  it.each(['You are a bitch', 'F@CK this', 'f*ck', 'sh!t', 'a$$hole', 'b!tch', 'kill yourself', 'send me nudes'])('refuses %s', (text) => {
    expect(hasBlockedLanguage(text)).toBe(true);
  });

  it.each([
    'Homework: analyse Macbeth’s guilt and the killing of Duncan.',
    'Biology: sexual reproduction in flowering plants, pages 40-42.',
    'History quiz on slavery in the Caribbean. Class costs $120.',
    'Scunthorpe, assessment, cocktail of reagents',
    'Simplify a*b + c*d, then email me@school. Great work!',
  ])('accepts school text: %s', (text) => {
    expect(hasBlockedLanguage(text)).toBe(false);
  });
});
