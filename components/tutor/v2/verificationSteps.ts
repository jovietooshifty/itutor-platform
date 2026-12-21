/**
 * The optional "iTutor Verified" badge: one status out of five steps.
 *
 * WHICH SOURCE WINS (T30, 13 Dec 2026):
 * 1. Verification v2, when VERIFICATION_V2_ENABLED (GET /api/tutor/verification-v2/state
 *    answers). It carries the reviewer's reason and the "needs more info" state.
 * 2. Otherwise profiles.tutor_verification_status — the badge's real source of
 *    truth: both the v1 decision (lib/verification/decide) and every v2 decision
 *    (lib/verificationV2/review -> setProfileStatus) write it, and the public
 *    profile reads it. A REJECTED or REVOKED profile is REJECTED here even if an
 *    older queued document is still SUBMITTED; uploading again sets the profile
 *    back to PENDING, so a real re-application still reads as under review.
 * 3. The latest v1 request only refines the in-between states and supplies the
 *    reason.
 *
 * - profile VERIFIED, or a latest request APPROVED -> Approved
 * - profile REJECTED / REVOKED, or request REJECTED -> Rejected
 * - latest request PROCESSING / READY_FOR_REVIEW   -> Under review
 * - latest request SUBMITTED                       -> Submitted
 * - no request                                     -> Not applied
 *
 * Before this, a rejected teacher whose profile said REJECTED but whose newest
 * request row was still queued read "Under review" everywhere.
 */

import { getVerificationV2Enabled } from '@/lib/verificationV2/clientHooks';

export const VERIFY_STEPS = ['Not applied', 'Submitted', 'Under review', 'Rejected', 'Approved'] as const;
export type VerifyStep = (typeof VERIFY_STEPS)[number];

export interface VerificationState {
  /**
   * Set when teacher verification v2 is on (GET /api/tutor/verification-v2/state
   * answered). Its status wins over the old request fields below.
   */
  v2?: { status: string; reason: string | null } | null;
  verificationStatus: string | null;
  pendingCount?: number;
  latestRequest: {
    status: string;
    reviewer_reason?: string | null;
    system_reason?: string | null;
    created_at?: string;
  } | null;
}

export function verifyStep(v: VerificationState | null): VerifyStep {
  if (!v) return 'Not applied';
  if (v.v2) {
    switch (v.v2.status) {
      case 'VERIFIED':
        return 'Approved';
      case 'IN_REVIEW':
        return 'Under review';
      case 'REJECTED':
      case 'REVOKED':
      case 'REVERIFICATION_REQUIRED':
        return 'Rejected';
      case 'IN_PROGRESS':
        // Sent back by the reviewer with a reason = "needs more info".
        return v.v2.reason ? 'Rejected' : 'Not applied';
      default:
        return 'Not applied';
    }
  }
  const profile = (v.verificationStatus ?? '').toUpperCase();
  const req = (v.latestRequest?.status ?? '').toUpperCase();
  if (profile === 'VERIFIED' || req === 'APPROVED') return 'Approved';
  if (profile === 'REJECTED' || profile === 'REVOKED' || req === 'REJECTED') return 'Rejected';
  if (req === 'PROCESSING' || req === 'READY_FOR_REVIEW') return 'Under review';
  if (req === 'SUBMITTED') return 'Submitted';
  if (profile === 'PROCESSING' || profile === 'PENDING') return 'Under review';
  return 'Not applied';
}

/** Tag tone for the step, matching Tag's tones. */
export function verifyTone(step: VerifyStep): 'brand' | 'warning' | 'danger' | 'outline' {
  if (step === 'Approved') return 'brand';
  if (step === 'Rejected') return 'danger';
  if (step === 'Submitted' || step === 'Under review') return 'warning';
  return 'outline';
}

/** Short label for the profile header chip. */
export function verifyChip(step: VerifyStep): string {
  if (step === 'Approved') return 'Verified';
  if (step === 'Submitted' || step === 'Under review') return 'Verification under review';
  if (step === 'Rejected') return 'Verification rejected';
  return 'Not verified';
}

/**
 * The status in the words the teacher should read: pending, needs more info,
 * approved, rejected (with the reason via verifyReason).
 */
export function verifyLabel(v: VerificationState | null): string {
  if (v?.v2) {
    switch (v.v2.status) {
      case 'VERIFIED':
        return 'Approved';
      case 'IN_REVIEW':
        return 'Pending review';
      case 'REJECTED':
        return 'Rejected';
      case 'REVOKED':
        return 'Verification removed';
      case 'REVERIFICATION_REQUIRED':
        return 'Please verify again';
      case 'IN_PROGRESS':
        return v.v2.reason ? 'Needs more info' : 'Started, not sent yet';
      default:
        return 'Not applied';
    }
  }
  const step = verifyStep(v);
  if (step === 'Rejected' && (v?.verificationStatus ?? '').toUpperCase() === 'REVOKED') return 'Verification removed';
  return step === 'Submitted' || step === 'Under review' ? 'Pending review' : step;
}

/** The reviewer's reason, when there is one to show. */
export function verifyReason(v: VerificationState | null): string | null {
  if (v?.v2) return v.v2.reason ?? null;
  // Only a REJECTED request's reason explains a rejection; a pending request's
  // system note is not a reason to show the teacher.
  if ((v?.latestRequest?.status ?? '').toUpperCase() !== 'REJECTED') return null;
  return v?.latestRequest?.reviewer_reason || v?.latestRequest?.system_reason || null;
}

export async function fetchVerification(): Promise<VerificationState | null> {
  // Verification v2 first: its state route answers 404 when the flag is off,
  // and then the old request API is the source, as before.
  try {
    // Flag off: skip the v2 route (it would answer 404) and go straight to the old API.
    const v2 = (await getVerificationV2Enabled())
      ? await fetch('/api/tutor/verification-v2/state', { cache: 'no-store' })
      : null;
    if (v2?.ok) {
      const s = await v2.json();
      if (s && typeof s.status === 'string') {
        return {
          v2: { status: s.status, reason: s.decisionReason ?? null },
          verificationStatus: s.status === 'VERIFIED' ? 'VERIFIED' : null,
          latestRequest: null,
        };
      }
    }
  } catch {
    /* fall through to the old API */
  }
  try {
    const res = await fetch('/api/verification/request', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as VerificationState;
  } catch {
    return null;
  }
}
