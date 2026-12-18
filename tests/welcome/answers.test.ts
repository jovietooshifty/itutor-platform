import { describe, expect, it } from 'vitest';
import { parseCountry, parseFullName, parsePhone, parseSchoolId, parseYearLevel } from '@/lib/welcome/answers';

describe('parseFullName', () => {
  it('joins first and last, collapsing spaces', () => {
    expect(parseFullName({ first: '  Mary  Ann ', last: 'Joseph' })).toEqual({ ok: true, value: { full_name: 'Mary Ann Joseph' } });
  });
  it('accepts hyphens, apostrophes, full stops and accents', () => {
    expect(parseFullName({ first: "D'Arcy-José", last: 'St. Hilaire' }).ok).toBe(true);
  });
  it('needs both parts', () => {
    expect(parseFullName({ first: 'Mary', last: '' }).ok).toBe(false);
    expect(parseFullName({ first: '', last: 'Joseph' }).ok).toBe(false);
    expect(parseFullName(null).ok).toBe(false);
  });
  it('refuses digits, symbols and over-long parts', () => {
    expect(parseFullName({ first: 'Mary1', last: 'Joseph' }).ok).toBe(false);
    expect(parseFullName({ first: 'Mary', last: '<b>' }).ok).toBe(false);
    expect(parseFullName({ first: 'a'.repeat(61), last: 'Joseph' }).ok).toBe(false);
  });
});

describe('parsePhone', () => {
  it('needs a leading + and stores digits only', () => {
    expect(parsePhone({ phone: '+1 (868) 555-1234' })).toEqual({ ok: true, value: { phone_number: '+18685551234' } });
  });
  it('refuses a local number with no country code', () => {
    expect(parsePhone({ phone: '868 555 1234' }).ok).toBe(false);
  });
  it('refuses letters and the wrong length', () => {
    expect(parsePhone({ phone: '+1868abc1234' }).ok).toBe(false);
    expect(parsePhone({ phone: '+12345' }).ok).toBe(false);
    expect(parsePhone({ phone: '+1234567890123456' }).ok).toBe(false);
    expect(parsePhone({}).ok).toBe(false);
  });
});

describe('parseYearLevel', () => {
  it('accepts the sign-up values only', () => {
    expect(parseYearLevel({ yearLevel: 'Form 4' }).ok).toBe(true);
    expect(parseYearLevel({ yearLevel: 'SEA' }).ok).toBe(true);
    expect(parseYearLevel({ yearLevel: 'Form 9' }).ok).toBe(false);
    expect(parseYearLevel({}).ok).toBe(false);
  });
});

describe('parseCountry', () => {
  it('upper-cases a two-letter code', () => {
    expect(parseCountry({ country: 'tt' })).toEqual({ ok: true, value: { country: 'TT' } });
    expect(parseCountry({ country: 'Trinidad' }).ok).toBe(false);
  });
});

describe('parseSchoolId', () => {
  it('needs a uuid', () => {
    expect(parseSchoolId({ institutionId: '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90' }).ok).toBe(true);
    expect(parseSchoolId({ institutionId: 'Queens Royal College' }).ok).toBe(false);
  });
});
