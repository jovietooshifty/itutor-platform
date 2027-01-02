// POST /api/messages/reports — report a message or a whole conversation
// (Figma S22-6 / MS07 "Report a problem"; migration 304).
//
//   { conversationId, messageId?, reason, details?, block? }
//
// The reporter must be in the conversation. A message report must be about
// someone else's message. The message text is copied into the report so it
// can still be reviewed if it is later unsent or expires. The reported person
// is never told. `block: true` also blocks them in the same step.
// At most 20 reports a day per person, so the queue cannot be flooded.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { isMissingTable, isReportReason, NOT_SWITCHED_ON, UUID_RE } from '@/lib/messaging/safety';
import { alertTeamOfReport } from '@/lib/moderation/reportAlert';

export const dynamic = 'force-dynamic';

const DAILY_LIMIT = 20;

export async function POST(req: NextRequest) {
  try {
    const supabase = await getServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    let body: any = null;
    try {
      body = await req.json();
    } catch {
      body = null;
    }
    const conversationId = String(body?.conversationId ?? '');
    const messageId = body?.messageId ? String(body.messageId) : null;
    const reason = body?.reason;
    const details = typeof body?.details === 'string' ? body.details.trim().slice(0, 1000) || null : null;
    const alsoBlock = body?.block === true;

    if (!UUID_RE.test(conversationId) || (messageId && !UUID_RE.test(messageId))) {
      return NextResponse.json({ error: 'This report is missing what it is about.' }, { status: 400 });
    }
    if (!isReportReason(reason)) return NextResponse.json({ error: 'Choose a reason.' }, { status: 400 });

    const admin = getServiceClient();
    const { data: conv } = await admin
      .from('conversations')
      .select('id, participant_1_id, participant_2_id')
      .eq('id', conversationId)
      .maybeSingle();
    const c = conv as { participant_1_id: string; participant_2_id: string } | null;
    if (!c || (c.participant_1_id !== user.id && c.participant_2_id !== user.id)) {
      return NextResponse.json({ error: 'This conversation could not be found.' }, { status: 404 });
    }
    let reported = c.participant_1_id === user.id ? c.participant_2_id : c.participant_1_id;

    let excerpt: string | null = null;
    let sentAt: string | null = null;
    if (messageId) {
      const { data: msg } = await admin
        .from('messages')
        .select('id, sender_id, content, created_at, conversation_id, attachment_name, attachment_type')
        .eq('id', messageId)
        .maybeSingle();
      const m = msg as any;
      if (!m || m.conversation_id !== conversationId) {
        return NextResponse.json({ error: 'That message could not be found.' }, { status: 404 });
      }
      if (m.sender_id === user.id) return NextResponse.json({ error: 'You can’t report your own message.' }, { status: 400 });
      reported = m.sender_id;
      excerpt =
        [m.content, m.attachment_type ? `[${m.attachment_type}${m.attachment_name ? `: ${m.attachment_name}` : ''}]` : null]
          .filter(Boolean)
          .join(' ')
          .slice(0, 2000) || null;
      sentAt = m.created_at;
    }

    const since = new Date(Date.now() - 86_400_000).toISOString();
    const { count, error: countErr } = await admin
      .from('message_reports')
      .select('id', { count: 'exact', head: true })
      .eq('reporter_id', user.id)
      .gte('created_at', since);
    if (countErr) {
      if (isMissingTable(countErr)) return NextResponse.json({ error: NOT_SWITCHED_ON }, { status: 503 });
      throw countErr;
    }
    if ((count ?? 0) >= DAILY_LIMIT) {
      return NextResponse.json({ error: 'You have sent a lot of reports today. Our team will get to them.' }, { status: 429 });
    }

    const { error } = await admin.from('message_reports').insert({
      reporter_id: user.id,
      reported_user_id: reported,
      conversation_id: conversationId,
      message_id: messageId,
      reason,
      details,
      message_excerpt: excerpt,
      message_sent_at: sentAt,
      also_blocked: alsoBlock,
    });
    if (error) {
      if (isMissingTable(error)) return NextResponse.json({ error: NOT_SWITCHED_ON }, { status: 503 });
      throw error;
    }

    let blocked = false;
    if (alsoBlock && reported && reported !== user.id) {
      const { data: target } = await admin.from('profiles').select('role').eq('id', reported).maybeSingle();
      if ((target as { role?: string } | null)?.role !== 'admin') {
        const { error: blockErr } = await admin
          .from('message_blocks')
          .upsert({ blocker_id: user.id, blocked_id: reported }, { onConflict: 'blocker_id,blocked_id', ignoreDuplicates: true });
        blocked = !blockErr;
      }
    }

    await alertTeamOfReport({ kind: 'private message', reason, appUrl: process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin });

    return NextResponse.json({ reported: true, blocked });
  } catch (err) {
    console.error('[POST /api/messages/reports]', err);
    return NextResponse.json({ error: 'The report did not send. Try again.' }, { status: 500 });
  }
}
