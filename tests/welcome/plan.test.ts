import { describe, expect, it } from 'vitest';
import { buildWelcomePlan, needsWelcomeFlow, requiredStepsLeft, type PlanInput } from '@/lib/welcome/plan';
import { WELCOME_BACK_VERSION } from '@/lib/welcome/version';

const base: PlanInput = {
  role: 'tutor',
  username: 'jsmith',
  display_name: 'Jane Smith',
  full_name: 'Jane Smith',
  phone_number: '+18685551234',
  school: 'Queens Royal College',
  institution_id: null,
  country: 'TT',
  form_level: 'Form 4',
  tutor_verification_status: 'VERIFIED',
  verificationV2Status: null,
  nameLocked: false,
  shortClass: null,
  payoutAddressMissing: false,
  welcomeBackVersion: 0,
};

const ids = (i: Partial<PlanInput>) => buildWelcomePlan({ ...base, ...i })!.steps.map((s) => s.id);

describe('needsWelcomeFlow', () => {
  it('is true for a tutor, student or parent behind the current version', () => {
    for (const role of ['tutor', 'student', 'parent']) {
      expect(needsWelcomeFlow({ role, welcomeBackVersion: 0 })).toBe(true);
    }
  });
  it('is false once the version is current', () => {
    expect(needsWelcomeFlow({ role: 'tutor', welcomeBackVersion: WELCOME_BACK_VERSION })).toBe(false);
  });
  it('is false for admins, reviewers and marketing staff', () => {
    for (const role of ['admin', 'marketing', null]) {
      expect(needsWelcomeFlow({ role, welcomeBackVersion: 0 })).toBe(false);
    }
  });
  it('fails open when the column is missing (migration 342 not applied)', () => {
    expect(needsWelcomeFlow({ role: 'tutor', welcomeBackVersion: null })).toBe(false);
  });
});

describe('tutor plan', () => {
  it('asks for nothing when everything is on file and the tutor is still verified', () => {
    expect(ids({})).toEqual([]);
  });
  it('asks for the missing phone, in order, with the payout address always last', () => {
    expect(
      ids({
        full_name: 'jsmith',
        display_name: null,
        phone_number: null,
        tutor_verification_status: null,
        school: null,
        payoutAddressMissing: true,
        shortClass: { id: 'c1', name: 'A' },
      })
    ).toEqual(['full_name', 'phone', 'verification', 'rename_class', 'school', 'payout_address']);
  });
  it('carries the payout card digits to the address step', () => {
    const plan = buildWelcomePlan({ ...base, payoutAddressMissing: true, payoutLast4: '4242' })!;
    expect(plan.steps.find((x) => x.id === 'payout_address')?.payoutLast4).toBe('4242');
  });
  it('does not ask a tutor with a locked legal name for a name', () => {
    expect(ids({ full_name: 'Jane', display_name: 'Jane', nameLocked: true })).not.toContain('full_name');
  });
  it('shows verification to every tutor who is not still VERIFIED', () => {
    for (const status of [null, 'PENDING', 'PROCESSING', 'REJECTED', 'REVERIFICATION_REQUIRED']) {
      expect(ids({ tutor_verification_status: status })).toContain('verification');
    }
  });
  it('treats a school id as a school on file', () => {
    expect(ids({ school: null, institution_id: 'abc' })).not.toContain('school');
  });
  it('makes verification and school optional, the rest required', () => {
    const plan = buildWelcomePlan({
      ...base,
      full_name: null,
      display_name: null,
      phone_number: '',
      tutor_verification_status: 'PENDING',
      school: '',
      payoutAddressMissing: true,
    })!;
    const optional = plan.steps.filter((s) => !s.required).map((s) => s.id);
    expect(optional).toEqual(['verification', 'school']);
    expect(requiredStepsLeft(plan).map((s) => s.id)).toEqual(['full_name', 'phone', 'payout_address']);
  });
  it('carries the status and the class to rename', () => {
    const plan = buildWelcomePlan({
      ...base,
      tutor_verification_status: 'reverification_required',
      shortClass: { id: 'c9', name: 'M' },
    })!;
    expect(plan.steps.find((s) => s.id === 'verification')?.verificationStatus).toBe('REVERIFICATION_REQUIRED');
    expect(plan.steps.find((s) => s.id === 'rename_class')?.classToRename).toEqual({ id: 'c9', name: 'M' });
  });
});

describe('student plan', () => {
  const student: Partial<PlanInput> = { role: 'student', tutor_verification_status: null };
  it('asks only for what is blank', () => {
    expect(ids({ ...student })).toEqual([]);
    expect(ids({ ...student, form_level: null, country: '', school: null })).toEqual(['year_level', 'country', 'school']);
  });
  it('asks for a name when the shown name is a single word', () => {
    expect(ids({ ...student, display_name: 'Jane', full_name: 'Jane' })).toEqual(['full_name']);
  });
  it('pre-fills the full name when full_name already holds two words', () => {
    const plan = buildWelcomePlan({ ...base, ...student, display_name: 'Jane', full_name: 'Jane Smith' })!;
    expect(plan.steps[0]).toMatchObject({ id: 'full_name', prefill: { first: 'Jane', last: 'Smith' } });
  });
  it('does not ask a student for a phone or payout address', () => {
    const got = ids({ ...student, phone_number: null, payoutAddressMissing: true });
    expect(got).not.toContain('phone');
    expect(got).not.toContain('payout_address');
  });
});

describe('parent plan', () => {
  it('asks for a name and an optional phone', () => {
    const plan = buildWelcomePlan({ ...base, role: 'parent', full_name: 'jsmith', display_name: null, phone_number: null })!;
    expect(plan.steps).toEqual([
      expect.objectContaining({ id: 'full_name', required: true }),
      expect.objectContaining({ id: 'phone', required: false }),
    ]);
  });
});

describe('greeting', () => {
  it('uses the first name, and none when only a username is on file', () => {
    expect(buildWelcomePlan(base)!.greetingName).toBe('Jane');
    expect(buildWelcomePlan({ ...base, display_name: null, full_name: 'jsmith' })!.greetingName).toBeNull();
  });
});

describe('other roles', () => {
  it('builds no plan', () => {
    expect(buildWelcomePlan({ ...base, role: 'admin' })).toBeNull();
  });
});
