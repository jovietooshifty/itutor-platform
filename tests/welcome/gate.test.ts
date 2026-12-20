import { describe, expect, it } from 'vitest';
import {
  isWelcomeGateExempt,
  profileBehindWelcome,
  safeNextAfterWelcome,
  shouldAskWelcomeRoute,
  welcomeFlowUrl,
} from '@/lib/welcome/gate';
import { WELCOME_BACK_VERSION } from '@/lib/welcome/version';

describe('profileBehindWelcome', () => {
  it('is true only for tutor, student, parent behind the version', () => {
    expect(profileBehindWelcome({ role: 'tutor', welcome_back_version: 0 })).toBe(true);
    expect(profileBehindWelcome({ role: 'student', welcome_back_version: 0 })).toBe(true);
    expect(profileBehindWelcome({ role: 'parent', welcome_back_version: 0 })).toBe(true);
    expect(profileBehindWelcome({ role: 'tutor', welcome_back_version: WELCOME_BACK_VERSION })).toBe(false);
    expect(profileBehindWelcome({ role: 'admin', welcome_back_version: 0 })).toBe(false);
  });
  it('fails open when the column is missing or the profile is', () => {
    expect(profileBehindWelcome({ role: 'tutor' })).toBe(false);
    expect(profileBehindWelcome(null)).toBe(false);
  });
});

describe('isWelcomeGateExempt', () => {
  it('lets through the flow, verification, feedback and every sign-in or sign-up page', () => {
    for (const p of [
      '/welcome-back',
      '/tutor/verification-v2',
      '/tutor/verification',
      '/verification',
      '/feedback/abc',
      '/login',
      '/signup/complete-role',
      '/forgot-password',
      '/reset-password',
      '/verify-code',
      '/auth/callback',
      '/api/anything',
    ]) {
      expect(isWelcomeGateExempt(p)).toBe(true);
    }
  });
  it('does not exempt ordinary pages, including old tutor pages', () => {
    for (const p of ['/tutor/dashboard', '/tutor/find-students', '/student/explore', '/parent/classes', '/']) {
      expect(isWelcomeGateExempt(p)).toBe(false);
    }
  });
});

describe('shouldAskWelcomeRoute', () => {
  const behind = { role: 'tutor', welcome_back_version: 0 };
  it('asks on an ordinary page for a pending profile', () => {
    expect(shouldAskWelcomeRoute(behind, '/tutor/find-students')).toBe(true);
  });
  it('does not ask on exempt pages or for a finished profile', () => {
    expect(shouldAskWelcomeRoute(behind, '/welcome-back')).toBe(false);
    expect(shouldAskWelcomeRoute({ role: 'tutor', welcome_back_version: WELCOME_BACK_VERSION }, '/tutor/dashboard')).toBe(false);
  });
});

describe('welcomeFlowUrl', () => {
  it('remembers a same-origin path', () => {
    expect(welcomeFlowUrl('/tutor/classes?x=1')).toBe('/welcome-back?next=%2Ftutor%2Fclasses%3Fx%3D1');
  });
  it('drops outside addresses, the landing page and exempt pages', () => {
    expect(welcomeFlowUrl('//evil.example')).toBe('/welcome-back');
    expect(welcomeFlowUrl('/\\evil.example')).toBe('/welcome-back');
    expect(welcomeFlowUrl('https://evil.example')).toBe('/welcome-back');
    expect(welcomeFlowUrl('/')).toBe('/welcome-back');
    expect(welcomeFlowUrl('/login')).toBe('/welcome-back');
    expect(welcomeFlowUrl(null)).toBe('/welcome-back');
  });
});

describe('safeNextAfterWelcome', () => {
  it('honours a same-origin path and refuses the rest', () => {
    expect(safeNextAfterWelcome('/student/explore/123')).toBe('/student/explore/123');
    expect(safeNextAfterWelcome('//evil.example')).toBeNull();
    expect(safeNextAfterWelcome('https://evil.example')).toBeNull();
    expect(safeNextAfterWelcome('/welcome-back')).toBeNull();
    expect(safeNextAfterWelcome(null)).toBeNull();
  });
});
