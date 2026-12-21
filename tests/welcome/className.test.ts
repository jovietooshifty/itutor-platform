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
  it('uses the create-class format: exam, subject, form level, last name', () => {
    expect(suggestClassName({ fullName: 'Sam Lee', subject: 'Mathematics', level: 'FORM_4' })).toBe('CSEC Mathematics Form 4 with Lee');
    expect(suggestClassName({ fullName: 'Sam Lee', subject: 'Chemistry', level: 'Form 2 (12–13)' })).toBe('Chemistry Form 2 with Lee');
    expect(suggestClassName({ fullName: 'Sam Lee', subject: 'CAPE Chemistry', level: 'CAPE' })).toBe('CAPE Chemistry with Lee');
  });
  it('falls back when the class has no subject or level', () => {
    expect(suggestClassName({ fullName: 'Sam Lee', subject: 'Maths' })).toBe('Maths with Lee');
    expect(suggestClassName({ fullName: 'Sam Lee' })).toBe('Lee’s class');
    expect(suggestClassName({})).toBe('My class');
  });
  it('always passes the welcome rule', () => {
    expect(welcomeClassNameError(suggestClassName({ fullName: 'Sam Lee', subject: 'Maths', level: 'FORM_3' }), 'Ma')).toBeNull();
    expect(welcomeClassNameError(suggestClassName({ fullName: 'Sam Lee' }), 'Ma')).toBeNull();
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
