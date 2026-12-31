// GET   /api/admin/stream-reports            open class stream reports (migration 346)
// PATCH /api/admin/stream-reports { id, action: 'remove' | 'dismiss' }
//   remove  deletes the reported post or reply; dismiss closes the report.

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/middleware/adminAuth';
import { getServiceClient } from '@/lib/supabase/server';
import { isMissingTable, UUID_RE } from '@/lib/messaging/safety';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireAdmin('full');
  if (auth.error) return auth.error;

  const { data, error } = await getServiceClient()
    .from('stream_reports')
    .select(
      `id, reason, details, excerpt, reply_id, created_at,
       reporter:profiles!stream_reports_reporter_id_fkey(full_name, email),
       reported:profiles!stream_reports_reported_user_id_fkey(id, full_name, email)`
    )
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) {
    if (isMissingTable(error)) return NextResponse.json({ reports: [] });
    console.error('[GET /api/admin/stream-reports]', error);
    return NextResponse.json({ error: 'Could not load reports.' }, { status: 500 });
  }
  return NextResponse.json({ reports: data ?? [] });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin('full');
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => null);
  const id = String(body?.id ?? '');
  const action = body?.action;
  if (!UUID_RE.test(id) || (action !== 'remove' && action !== 'dismiss')) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }

  const admin = getServiceClient();
  const { data: report } = await admin.from('stream_reports').select('post_id, reply_id').eq('id', id).maybeSingle();
  if (!report) return NextResponse.json({ error: 'Report not found' }, { status: 404 });

  const reviewed = {
    status: action === 'remove' ? 'actioned' : 'dismissed',
    reviewed_by: auth.user!.id,
    reviewed_at: new Date().toISOString(),
  };
  // Record the decision first: deleting the post clears post_id on the report.
  const { error: updateErr } = await admin.from('stream_reports').update(reviewed).eq('id', id);
  if (updateErr) return NextResponse.json({ error: 'Could not update the report.' }, { status: 500 });

  if (action === 'remove') {
    const table = report.reply_id ? 'stream_replies' : 'stream_posts';
    const target = report.reply_id ?? report.post_id;
    if (target) {
      const { error } = await admin.from(table).delete().eq('id', target);
      if (error) {
        await admin.from('stream_reports').update({ status: 'open', reviewed_by: null, reviewed_at: null }).eq('id', id);
        return NextResponse.json({ error: 'Could not remove the content.' }, { status: 500 });
      }
    }
  }
  return NextResponse.json({ ok: true });
}
