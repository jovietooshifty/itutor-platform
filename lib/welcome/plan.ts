/**
 * The Welcome back plan: which Phase 2 steps this user still has to do.
 *
 * Pure. It takes what is already on file and returns the steps in order, so it
 * can be unit tested with fixture profiles and run on the server (the route) or
 * anywhere else. It never reads a database; lib/welcome/load.ts gathers the input.
 *
 * Phase 2 asks ONLY for what is missing: a user who already has a full name, a
 * school or a phone number is never asked again. The plan is recomputed from what
 * is saved, so closing the tab halfway resumes at the next missing step.
 */

import { fullNameMissing, greetingName, namePrefill, type NamePrefill } from '@/lib/utils/fullNameRule';
import { isWelcomeRole, WELCOME_BACK_VERSION, type WelcomeRole } from './version';

export type StepId =
  | 'full_name'
  | 'phone'
  | 'verification'
  | 'rename_class'
  | 'school'
  | 'payout_address'
  | 'year_level'
  | 'country';

export interface WelcomeStep {
  id: StepId;
  /**
   * Required steps block the end of the flow until their answer is saved.
   * A step that is not required can be skipped, and a skipped optional step never
   * brings the flow back. Verification is shown to every tutor but finishing it is
   * not required.
   */
  required: boolean;
  /** full_name only: what to put in the first and last name boxes. */
  prefill?: NamePrefill;
  /** verification only: the profile's verification status, as stored. */
  verificationStatus?: string | null;
  /** verification only: the new system's record status (IN_PROGRESS means a half-finished application). */
  verificationV2Status?: string | null;
  /** rename_class only: the live class whose name is too short. */
  classToRename?: { id: string; name: string };
  /** payout_address only: the last 4 digits of the payout account the tutor entered, if any. */
  payoutLast4?: string | null;
}

export interface WelcomePlan {
  role: WelcomeRole;
  /** First name for the greeting, or null when only a username is on file. */
  greetingName: string | null;
  steps: WelcomeStep[];
}

/** Everything the plan reads. Gathered by lib/welcome/load.ts. */
export interface PlanInput {
  role: string | null;
  username: string | null;
  display_name: string | null;
  full_name: string | null;
  phone_number: string | null;
  school: string | null;
  institution_id: string | null;
  country: string | null;
  form_level: string | null;
  tutor_verification_status: string | null;
  /** The tutor's record in the new verification system, if they have one. */
  verificationV2Status: string | null;
  /** Tutor whose legal name is set by the ID check: asked for no name. */
  nameLocked: boolean;
  /** Tutor's first live class whose name is under 3 letters, if any. */
  shortClass: { id: string; name: string } | null;
  /** Tutor has a payout account with no address in either format. */
  payoutAddressMissing: boolean;
  /** Last 4 digits of that payout account, so the address screen can name it. */
  payoutLast4?: string | null;
  /** profiles.welcome_back_version, or null when the column is not there yet. */
  welcomeBackVersion: number | null;
}

const blank = (v: string | null | undefined) => !v || v.trim() === '';

/**
 * Is this profile still to go through the flow?
 *
 * False for roles the flow is not written for, and false when the column is
 * missing (migration 342 not applied): the flow fails OPEN, never locks anyone in.
 */
export function needsWelcomeFlow(input: Pick<PlanInput, 'role' | 'welcomeBackVersion'>): boolean {
  if (!isWelcomeRole(input.role)) return false;
  if (typeof input.welcomeBackVersion !== 'number') return false;
  return input.welcomeBackVersion < WELCOME_BACK_VERSION;
}

const hasSchool = (i: PlanInput) => !blank(i.school) || !blank(i.institution_id);

export function buildWelcomePlan(input: PlanInput): WelcomePlan | null {
  if (!isWelcomeRole(input.role)) return null;
  const role = input.role;
  const steps: WelcomeStep[] = [];

  const nameSteps = () => {
    // A verified tutor's legal name replaces both name columns and locks them.
    if (role === 'tutor' && input.nameLocked) return;
    if (fullNameMissing(input)) {
      steps.push({ id: 'full_name', required: true, prefill: namePrefill(input) });
    }
  };

  if (role === 'tutor') {
    nameSteps();
    if (blank(input.phone_number)) steps.push({ id: 'phone', required: true });

    // Always shown, except to a tutor who is still VERIFIED (carried over and not yet
    // asked to verify again): the launch-day admin run moves them to "asked to verify
    // again" before they see the flow, so there is nothing to show until then.
    const status = (input.tutor_verification_status ?? '').toUpperCase() || null;
    if (status !== 'VERIFIED') {
      steps.push({
        id: 'verification',
        required: false,
        verificationStatus: status,
        verificationV2Status: (input.verificationV2Status ?? '').toUpperCase() || null,
      });
    }

    if (input.shortClass) {
      steps.push({ id: 'rename_class', required: true, classToRename: input.shortClass });
    }
    if (!hasSchool(input)) steps.push({ id: 'school', required: false });
    // Always last.
    if (input.payoutAddressMissing) steps.push({ id: 'payout_address', required: true, payoutLast4: input.payoutLast4 ?? null });
  } else if (role === 'student') {
    nameSteps();
    if (blank(input.form_level)) steps.push({ id: 'year_level', required: true });
    if (blank(input.country)) steps.push({ id: 'country', required: true });
    if (!hasSchool(input)) steps.push({ id: 'school', required: false });
    // Subjects waits on open question 10 (two places store them).
  } else {
    // Parents are not asked for a phone number (owner, 18 Dec 2026): a name is all they are asked.
    nameSteps();
  }

  return { role, greetingName: greetingName(input), steps };
}

/** The steps that must be answered before the flow can end. */
export function requiredStepsLeft(plan: WelcomePlan): WelcomeStep[] {
  return plan.steps.filter((s) => s.required);
}
