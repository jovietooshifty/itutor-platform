import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// vi.mock is hoisted above the imports, so what its factories use has to be too.
const { rpc, refund } = vi.hoisted(() => ({ rpc: vi.fn(), refund: vi.fn() }));

vi.mock('@/lib/supabase/server', () => ({
  getServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 't1' } }, error: null }) }, rpc }),
  getServiceClient: () => ({}),
}));
vi.mock('@/lib/auth/groupAccess', () => ({
  resolveGroupActor: async () => ({ authorized: true, isAdminOverride: false, group: { status: 'PUBLISHED' } }),
  auditAdminOverride: async () => {},
}));
vi.mock('@/lib/server/classPayingStudents', () => ({
  payingStudentBlock: async () => ({ status: 'clear' }),
  isPayingStudentsError: () => false,
  payingStudentsResponseBody: () => ({}),
}));
vi.mock('@/lib/services/secureSpotService', () => ({ refundSecuredSpotsForClass: vi.fn() }));
vi.mock('@/lib/payments/courseFeeRefund', () => ({ refundCourseFeesForClass: refund }));

import { DELETE } from '@/app/api/classes/[id]/route';
import { isTutorReactivatable, tutorArchiveReason } from '@/lib/server/classActivity';

const archive = (body: object) =>
  DELETE(new NextRequest('http://localhost/api/classes/c1', { method: 'DELETE', body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: 'c1' }),
  });

beforeEach(() => {
  rpc.mockReset();
  refund.mockReset();
});

describe('a tutor archiving their own class', () => {
  it.each([
    ['has_future_sessions', 409],
    ['has_unpaid_dues', 409],
    ['already_archived', 410],
    ['not_owner', 403],
  ])('reports the %s refusal and refunds nobody', async (error, code) => {
    rpc.mockResolvedValue({ data: { ok: false, error, count: 2 }, error: null });
    const res = await archive({});
    expect(res.status).toBe(code);
    expect(refund).not.toHaveBeenCalled();
  });

  it('archives, marks the archive as the tutor’s and keeps their note', async () => {
    rpc.mockResolvedValue({ data: { ok: true }, error: null });
    const res = await archive({ reason: 'Course finished' });
    expect(res.status).toBe(200);
    expect(rpc.mock.calls[0][1].p_reason).toBe('manual: Course finished');
  });

  it('can be undone by the tutor, unlike an archive by the iTutor team', () => {
    expect(isTutorReactivatable(tutorArchiveReason(null))).toBe(true);
    expect(isTutorReactivatable(tutorArchiveReason('  Too few students '))).toBe(true);
    expect(isTutorReactivatable('Breaks the listing rules')).toBe(false);
    expect(isTutorReactivatable(null)).toBe(false);
  });
});
