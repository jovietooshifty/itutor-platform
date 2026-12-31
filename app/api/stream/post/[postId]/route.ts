import { hasBlockedLanguage, BLOCKED_TEXT_MESSAGE } from '@/lib/moderation/contentFilter';
import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { resolveGroupActor, auditAdminOverride } from '@/lib/auth/groupAccess';

type Params = { params: Promise<{ postId: string }> };

export const dynamic = 'force-dynamic';

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const supabase = await getServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { postId } = await params;
    const service = getServiceClient();

    const { data: post, error: fetchError } = await service
      .from('stream_posts')
      .select('id, group_id, author_id')
      .eq('id', postId)
      .single();

    if (fetchError || !post) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 });
    }

    const actor = await resolveGroupActor({ groupId: post.group_id, userId: user.id, email: user.email });
    const isClassTutor = actor.actingAsTutor;
    const isAuthor = post.author_id === user.id;

    const body = await req.json();
    const { pinned, pin_duration_hours, message_body } = body ?? {};

    const update: Record<string, any> = {};

    if (typeof pinned === 'boolean') {
      if (!isClassTutor) {
        return NextResponse.json({ error: 'Only the tutor can pin posts' }, { status: 403 });
      }
      let pinExpiresAt: string | null = null;
      if (pinned && typeof pin_duration_hours === 'number' && pin_duration_hours > 0) {
        pinExpiresAt = new Date(Date.now() + pin_duration_hours * 60 * 60 * 1000).toISOString();
      }
      update.pinned_at = pinned ? new Date().toISOString() : null;
      update.pin_expires_at = pinned ? pinExpiresAt : null;
    }

    if (typeof message_body === 'string') {
      if (!isAuthor) {
        return NextResponse.json({ error: 'Only the author can edit this post' }, { status: 403 });
      }
      const trimmed = message_body.trim();
      if (trimmed.length === 0) {
        return NextResponse.json({ error: 'Message cannot be empty' }, { status: 400 });
      }
      if (hasBlockedLanguage(trimmed)) {
        return NextResponse.json({ error: BLOCKED_TEXT_MESSAGE }, { status: 422 });
      }
      update.message_body = trimmed;
    }

    if (Object.keys(update).length === 0) {
      return NextResponse.json({ error: 'No supported fields provided' }, { status: 400 });
    }

    const { error: updateError } = await service
      .from('stream_posts')
      .update(update)
      .eq('id', postId);

    if (updateError) throw updateError;

    await auditAdminOverride(actor, 'stream.post.update', { postId, fields: Object.keys(update) });

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[PATCH /api/stream/post/[postId]]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const supabase = await getServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { postId } = await params;
    const service = getServiceClient();

    const { data: post, error: fetchError } = await service
      .from('stream_posts')
      .select('id, author_id, group_id')
      .eq('id', postId)
      .single();

    if (fetchError || !post) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 });
    }

    const actor = await resolveGroupActor({ groupId: post.group_id, userId: user.id, email: user.email });
    const isTutorOwner = actor.actingAsTutor;
    const isAuthor = post.author_id === user.id;

    if (!isTutorOwner && !isAuthor) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { error: deleteError } = await service.from('stream_posts').delete().eq('id', postId);

    if (deleteError) throw deleteError;

    await auditAdminOverride(actor, 'stream.post.delete', { postId });

    return new NextResponse(null, { status: 204 });
  } catch (err) {
    console.error('[DELETE /api/stream/post/[postId]]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
