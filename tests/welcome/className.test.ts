import { describe, expect, it } from 'vitest';
import { suggestClassName, welcomeClassNameError } from '@/lib/welcome/className';
import { isHomePath } from '@/lib/welcome/home';

describe('welcomeClassNameError', () => {
  it('rejects repeated letters and short names', () => {
    expect(welcomeClassNameError('CCC', 'Ma')).not.toBeNull();
    expect(welcomeClassNameError('aaaaaa', 'Ma')).not.toBeNull();
    expect(welcomeClassNameError('Ma', 'Ma')).not.toBeNull();
    expect(welcomeClassNameError('abab', 'Ma')).not.toBeNull();
  });
  it('rejects the old name again', () => {
    expect(welcomeClassNameError('Maths', 'maths')).not.toBeNull();
  });
  it('accepts a real name', () => {
    expect(welcomeClassNameError('Form 4 Maths with Sam', 'Ma')).toBeNull();
    expect(welcomeClassNameError('Maths', 'Ma')).toBeNull();
  });
});

describe('suggestClassName', () => {
  it('builds from level, subject and first name', () => {
    expect(suggestClassName({ firstName: 'Sam Lee', subject: 'Maths', level: 'Form 4' })).toBe('Form 4 Maths with Sam');
    expect(suggestClassName({ firstName: 'Sam', subject: 'Maths' })).toBe('Maths with Sam');
    expect(suggestClassName({ firstName: 'Sam' })).toBe('Sam’s class');
    expect(suggestClassName({})).toBe('My class');
    expect(welcomeClassNameError(suggestClassName({ firstName: 'Sam', subject: 'Maths' }), 'Ma')).toBeNull();
  });
});

describe('isHomePath', () => {
  it('treats the role home as home, not a deep link', () => {
    expect(isHomePath('/tutor/dashboard', 'tutor')).toBe(true);
    expect(isHomePath('/tutor/dashboard/?x=1', 'tutor')).toBe(true);
    expect(isHomePath('/', 'student')).toBe(true);
    expect(isHomePath('/tutor/classes/abc', 'tutor')).toBe(false);
    expect(isHomePath('/student/dashboard', 'tutor')).toBe(false);
  });
});
