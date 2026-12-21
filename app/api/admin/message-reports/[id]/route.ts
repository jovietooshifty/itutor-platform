// /api/admin/message-reports/[id]
//
//   GET    the conversation around the reported message (the 15 messages
//          before and after it, or the latest 30 for a conversation report).
//          Always written to admin_audit_log: reading a private chat is on the
//          record (spec: "Staff use restricted tools with an audited reason").
//   PATCH  { status: 'reviewed'|'actioned'|'dismissed'|'open', note? }
//
// Suspending an account stays on /admin/accounts/[id]; the page links there.

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/middleware/adminAuth';
import { getServiceClient } from '@/lib/supabase/server';
import { logAdminAction } from '@/lib/services/adminAudit';
import { isMissingTable, UUID_RE } from '@/lib/messaging/safety';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const auth = await requireAdmin('full');
  if (auth.error) return auth.error;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const admin = getServiceClient();
  const { data: report, error } = await admin
    .from('message_reports')
    .select('id, conversation_id, message_id, message_sent_at, reported_user_id')
    .eq('id', id)
    .maybeSingle();
  if (error) {
    if (isMissingTable(error)) return NextResponse.json({ error: 'Migration 304 is not applied.' }, { status: 503 });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  const r = report as any;
  if (!r?.conversation_id) return NextResponse.json({ messages: [], note: 'The conversation no longer exists.' });

  const cols = 'id, sender_id, content, created_at, attachment_type, attachment_name';
  let rows: any[] = [];
  if (r.message_sent_at) {
    const [before, after] = await Promise.all([
      admin.from('messages').select(cols).eq('conversation_id', r.conversation_id).lte('created_at', r.message_sent_at).order('created_at', { ascending: false }).limit(16),
      admin.from('messages').select(cols).eq('conversation_id', r.conversation_id).gt('created_at', r.message_sent_at).order('created_at', { ascending: true }).limit(15),
    ]);
    rows = [...(before.data ?? []).reverse(), ...(after.data ?? [])];
  } else {
    const { data } = await admin.from('messages').select(cols).eq('conversation_id', r.conversation_id).order('created_at', { ascending: false }).limit(30);
    rows = (data ?? []).reverse();
  }

  const senderIds = Array.from(new Set(rows.map((m) => m.sender_id)));
  const { data: people } = senderIds.length
    ? await admin.from('profiles').select('id, full_name, display_name, role').in('id', senderIds)
    : { data: [] as any[] };
  const byId = new Map((people ?? []).map((p: any) => [p.id, p]));

  await logAdminAction(
    { id: auth.user?.id ?? null, email: (auth.profile as any)?.email ?? null },
    {
      action: 'message_report.view_conversation',
      targetType: 'message_report',
      targetId: id,
      details: { conversation_id: r.conversation_id, messages_shown: rows.length },
      reason: 'Reviewing a reported message',
    }
  );

  return NextResponse.json({
    messages: rows.map((m) => {
      const p: any = byId.get(m.sender_id);
      return {
        id: m.id,
        senderId: m.sender_id,
        senderName: p?.display_name || p?.full_name || 'Unknown',
        senderRole: p?.role ?? null,
        content: m.content,
        attachment: m.attachment_type ? `${m.attachment_type}${m.attachment_name ? `: ${m.attachment_name}` : ''}` : null,
        createdAt: m.created_at,
        reported: m.id === r.message_id,
      };
    }),
  });
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin('full');
  if (auth.error) return auth.error;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  let body: any = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const status = String(body?.status ?? '');
  if (!['open', 'reviewed', 'actioned', 'dismissed'].includes(status)) {
    return NextResponse.json({ error: 'Choose a status.' }, { status: 400 });
  }
  const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 1000) || null : null;

  const admin = getServiceClient();
  const { error } = await admin
    .from('message_reports')
    .update({
      status,
      review_note: note,
      reviewed_by: status === 'open' ? null : auth.user?.id ?? null,
      reviewed_at: status === 'open' ? null : new Date().toISOString(),
    })
    .eq('id', id);
  if (error) {
    if (isMissingTable(error)) return NextResponse.json({ error: 'Migration 304 is not applied.' }, { status: 503 });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await logAdminAction(
    { id: auth.user?.id ?? null, email: (auth.profile as any)?.email ?? null },
    { action: 'message_report.status', targetType: 'message_report', targetId: id, details: { status }, reason: note }
  );
  return NextResponse.json({ ok: true });
}
