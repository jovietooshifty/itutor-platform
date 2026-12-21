// GET /api/admin/message-reports?status=open|reviewed|actioned|dismissed|all
//
// The safety team's queue (migration 304). Each report carries who reported,
// who was reported, the reason, the reporter's note and the message text as it
// was when reported. The surrounding conversation is NOT included here: it is
// fetched one report at a time from /api/admin/message-reports/[id], which
// writes an audit row, so reading private chats is always on the record.

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/middleware/adminAuth';
import { getServiceClient } from '@/lib/supabase/server';
import { isMissingTable } from '@/lib/messaging/safety';

export const dynamic = 'force-dynamic';

const STATUSES = ['open', 'reviewed', 'actioned', 'dismissed'];

export async function GET(req: NextRequest) {
  const auth = await requireAdmin('full');
  if (auth.error) return auth.error;

  const status = new URL(req.url).searchParams.get('status') ?? 'open';
  const admin = getServiceClient();
  let q = admin
    .from('message_reports')
    .select(
      `id, reason, details, message_excerpt, message_sent_at, also_blocked, status, review_note, reviewed_at, created_at,
       conversation_id, message_id, reporter_id, reported_user_id,
       reporter:profiles!message_reports_reporter_id_fkey(full_name, display_name, email, role),
       reported:profiles!message_reports_reported_user_id_fkey(full_name, display_name, email, role)`
    )
    .order('created_at', { ascending: false })
    .limit(200);
  if (STATUSES.includes(status)) q = q.eq('status', status);

  const { data, error } = await q;
  if (error) {
    if (isMissingTable(error)) return NextResponse.json({ reports: [], available: false });
    console.error('[GET /api/admin/message-reports]', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // How many reports each reported person has, so repeat reports stand out.
  const ids = Array.from(new Set((data ?? []).map((r: any) => r.reported_user_id).filter(Boolean)));
  const totals: Record<string, number> = {};
  if (ids.length) {
    const { data: all } = await admin.from('message_reports').select('reported_user_id').in('reported_user_id', ids);
    for (const r of (all ?? []) as Array<{ reported_user_id: string }>) totals[r.reported_user_id] = (totals[r.reported_user_id] ?? 0) + 1;
  }

  const name = (p: any) => p?.display_name || p?.full_name || p?.email || 'Unknown';
  return NextResponse.json({
    available: true,
    reports: (data ?? []).map((r: any) => ({
      id: r.id,
      reason: r.reason,
      details: r.details,
      excerpt: r.message_excerpt,
      sentAt: r.message_sent_at,
      alsoBlocked: r.also_blocked,
      status: r.status,
      reviewNote: r.review_note,
      reviewedAt: r.reviewed_at,
      createdAt: r.created_at,
      conversationId: r.conversation_id,
      messageId: r.message_id,
      reporter: { id: r.reporter_id, name: name(r.reporter), role: r.reporter?.role ?? null },
      reported: r.reported_user_id
        ? { id: r.reported_user_id, name: name(r.reported), role: r.reported?.role ?? null, totalReports: totals[r.reported_user_id] ?? 1 }
        : null,
    })),
  });
}
