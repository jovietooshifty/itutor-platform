/**
 * The optional "iTutor Verified" badge as the canvas draws it (m27, d11): one
 * status out of five steps. Derived from GET /api/verification/request, which
 * answers the profile's tutor_verification_status plus the latest request.
 *
 * - profile VERIFIED, or a latest request APPROVED -> Approved
 * - latest request REJECTED                        -> Changes requested
 * - latest request PROCESSING / READY_FOR_REVIEW   -> Under review
 * - latest request SUBMITTED                       -> Submitted
 * - no request                                     -> Not applied
 *
 * A profile at PROCESSING with no readable request still counts as under
 * review rather than "Not applied", so the screen never invites a second
 * application while one is open.
 */

export const VERIFY_STEPS = ['Not applied', 'Submitted', 'Under review', 'Changes requested', 'Approved'] as const;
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
        return 'Changes requested';
      case 'IN_PROGRESS':
        // Sent back by the reviewer with a reason = "needs more info".
        return v.v2.reason ? 'Changes requested' : 'Not applied';
      default:
        return 'Not applied';
    }
  }
  const profile = (v.verificationStatus ?? '').toUpperCase();
  const req = (v.latestRequest?.status ?? '').toUpperCase();
  if (profile === 'VERIFIED' || req === 'APPROVED') return 'Approved';
  if (req === 'REJECTED') return 'Changes requested';
  if (req === 'PROCESSING' || req === 'READY_FOR_REVIEW') return 'Under review';
  if (req === 'SUBMITTED') return 'Submitted';
  if (profile === 'PROCESSING' || profile === 'PENDING') return 'Under review';
  return 'Not applied';
}

/** Tag tone for the step, matching Tag's tones. */
export function verifyTone(step: VerifyStep): 'brand' | 'warning' | 'danger' | 'outline' {
  if (step === 'Approved') return 'brand';
  if (step === 'Changes requested') return 'danger';
  if (step === 'Submitted' || step === 'Under review') return 'warning';
  return 'outline';
}

/** Short label for the profile header chip. */
export function verifyChip(step: VerifyStep): string {
  if (step === 'Approved') return 'Verified';
  if (step === 'Submitted' || step === 'Under review') return 'Verification under review';
  if (step === 'Changes requested') return 'Verification needs changes';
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
  return step === 'Changes requested' ? 'Rejected' : step === 'Submitted' || step === 'Under review' ? 'Pending review' : step;
}

/** The reviewer's reason, when there is one to show. */
export function verifyReason(v: VerificationState | null): string | null {
  if (v?.v2) return v.v2.reason ?? null;
  return v?.latestRequest?.reviewer_reason || v?.latestRequest?.system_reason || null;
}

export async function fetchVerification(): Promise<VerificationState | null> {
  // Verification v2 first: its state route answers 404 when the flag is off,
  // and then the old request API is the source, as before.
  try {
    const v2 = await fetch('/api/tutor/verification-v2/state', { cache: 'no-store' });
    if (v2.ok) {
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
