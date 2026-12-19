// GET /api/admin/finance/activity?type=payouts|refunds|subscriptions|commission|access|sync&q=&before=ISO
// Every finance action, newest first, 100 per page.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { loadNames } from '@/lib/finance/data';
import { ACTIVITY_TYPES, activityType, describeActivity } from '@/lib/finance/activityLabels';
import { errorResponse, isUuid } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const PAGE = 100;

export async function GET(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;

  const sp = new URL(request.url).searchParams;
  const type = ACTIVITY_TYPES.find((t) => t.key === sp.get('type'));
  const q = (sp.get('q') ?? '').replace(/[,()*%\\]/g, ' ').trim().slice(0, 80);
  const before = sp.get('before');

  const admin = getServiceClient();
  try {
    let query = admin
      .from('fin_activity_log')
      .select('id, actor_email, action, entity_type, entity_id, before, after, note, created_at')
      .order('created_at', { ascending: false })
      .limit(PAGE + 1);
    if (type) query = query.or(type.prefixes.map((p) => `action.like.${p}%`).join(','));
    if (q) query = query.or(`actor_email.ilike.%${q}%,action.ilike.%${q}%,note.ilike.%${q}%,entity_id.ilike.%${q}%`);
    if (before && !Number.isNaN(Date.parse(before))) query = query.lt('created_at', before);

    const { data, error } = await query;
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as any[];
    const page = rows.slice(0, PAGE);

    const subjectIds = page.map((r) => (r.entity_type === 'tutor' && isUuid(r.entity_id) ? r.entity_id : r.after?.tutor_id)).filter(isUuid);
    const names = await loadNames(admin, subjectIds);

    return NextResponse.json({
      entries: page.map((r) => {
        const subjectId = r.entity_type === 'tutor' && isUuid(r.entity_id) ? r.entity_id : r.after?.tutor_id;
        const subject = isUuid(subjectId) ? names.get(subjectId)?.name ?? null : r.after?.tutor ?? null;
        return {
          id: r.id,
          when: r.created_at,
          who: r.actor_email ?? 'system',
          action: r.action,
          type: activityType(r.action),
          what: describeActivity({ action: r.action, before: r.before, after: r.after, note: r.note, subject }),
          note: r.note,
        };
      }),
      next: rows.length > PAGE ? page[page.length - 1].created_at : null,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
