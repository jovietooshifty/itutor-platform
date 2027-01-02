// POST /api/stream/reports — report a class stream post or reply (migration 347).
//
//   { postId, replyId?, reason, details?, block? }
//
// The reporter must be able to see the class (tutor, member, or parent of an
// enrolled child). `block: true` also blocks the author. The author is never told.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { resolveGroupActor } from '@/lib/auth/groupAccess';
import { isParentOfEnrolledChild } from '@/lib/server/parentClassAccess';
import { isMissingTable, isReportReason, NOT_SWITCHED_ON, UUID_RE } from '@/lib/messaging/safety';
import { alertTeamOfReport } from '@/lib/moderation/reportAlert';

export const dynamic = 'force-dynamic';

const DAILY_LIMIT = 20;

export async function POST(req: NextRequest) {
  try {
    const supabase = await getServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => null);
    const postId = String(body?.postId ?? '');
    const replyId = body?.replyId ? String(body.replyId) : null;
    const reason = body?.reason;
    const details = typeof body?.details === 'string' ? body.details.trim().slice(0, 1000) || null : null;

    if (!UUID_RE.test(postId) || (replyId && !UUID_RE.test(replyId))) {
      return NextResponse.json({ error: 'This report is missing what it is about.' }, { status: 400 });
    }
    if (!isReportReason(reason)) return NextResponse.json({ error: 'Choose a reason.' }, { status: 400 });

    const admin = getServiceClient();
    const { data: post } = await admin
      .from('stream_posts')
      .select('id, group_id, author_id, message_body')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return NextResponse.json({ error: 'That post could not be found.' }, { status: 404 });

    const actor = await resolveGroupActor({ groupId: post.group_id, userId: user.id, email: user.email });
    if (!actor.actingAsTutor) {
      const { data: membership } = await admin
        .from('group_members')
        .select('status')
        .eq('group_id', post.group_id)
        .eq('user_id', user.id)
        .maybeSingle();
      const member = !!membership && ['approved', 'active', 'invited'].includes(membership.status);
      if (!member && !(await isParentOfEnrolledChild(admin, user.id, post.group_id))) {
        return NextResponse.json({ error: 'That post could not be found.' }, { status: 404 });
      }
    }

    let target = { author_id: post.author_id as string, message_body: post.message_body as string };
    if (replyId) {
      const { data: reply } = await admin
        .from('stream_replies')
        .select('post_id, author_id, message_body')
        .eq('id', replyId)
        .maybeSingle();
      if (!reply || reply.post_id !== postId) {
        return NextResponse.json({ error: 'That reply could not be found.' }, { status: 404 });
      }
      target = reply;
    }
    if (target.author_id === user.id) {
      return NextResponse.json({ error: 'You can’t report your own post.' }, { status: 400 });
    }

    const since = new Date(Date.now() - 86_400_000).toISOString();
    const { count, error: countErr } = await admin
      .from('stream_reports')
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

    const { error } = await admin.from('stream_reports').insert({
      reporter_id: user.id,
      reported_user_id: target.author_id,
      group_id: post.group_id,
      post_id: postId,
      reply_id: replyId,
      reason,
      details,
      excerpt: (target.message_body ?? '').slice(0, 2000) || null,
    });
    if (error) {
      if (isMissingTable(error)) return NextResponse.json({ error: NOT_SWITCHED_ON }, { status: 503 });
      throw error;
    }

    let blocked = false;
    if (body?.block === true) {
      const { data: author } = await admin.from('profiles').select('role').eq('id', target.author_id).maybeSingle();
      if (author?.role !== 'admin') {
        const { error: blockErr } = await admin
          .from('message_blocks')
          .upsert({ blocker_id: user.id, blocked_id: target.author_id }, { onConflict: 'blocker_id,blocked_id', ignoreDuplicates: true });
        blocked = !blockErr;
      }
    }

    await alertTeamOfReport({ kind: 'class post', reason, appUrl: process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin });

    return NextResponse.json({ reported: true, blocked });
  } catch (err) {
    console.error('[POST /api/stream/reports]', err);
    return NextResponse.json({ error: 'The report did not send. Try again.' }, { status: 500 });
  }
}
