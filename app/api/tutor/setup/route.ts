import { authenticateUser, requireTutor } from '@/lib/api/groupAuth';
import { fail, ok } from '@/lib/api/http';
import { getServiceClient } from '@/lib/supabase/server';
import { computeTutorSetup } from '@/lib/tutor/setupChecklist';

export const dynamic = 'force-dynamic';

/**
 * GET /api/tutor/setup — the signed-in tutor's setup checklist, computed from
 * real data (see lib/tutor/setupChecklist.ts). Scoped to the caller only.
 */
export async function GET() {
  try {
    const user = await authenticateUser();
    if (!user) return fail('Unauthorized', 401);
    if (!(await requireTutor(user.id))) return fail('Tutor role required', 403);
    return ok(await computeTutorSetup(getServiceClient(), user.id));
  } catch (error: any) {
    return fail(error?.message ?? 'Internal server error', 500);
  }
}
