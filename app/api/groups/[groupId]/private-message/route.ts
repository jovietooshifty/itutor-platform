import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';

type Params = { params: Promise<{ groupId: string }> };

// POST /api/groups/[groupId]/private-message
// Creates or retrieves a 1:1 conversation between the student and the group tutor,
// tagged with group_context_id so both parties know it originated from this group.
export const dynamic = 'force-dynamic';

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const { groupId } = await params;
    const supabase = await getServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const service = getServiceClient();

    // Validate: user must be an approved member of this group
    const { data: group } = await service
      .from('groups')
      .select('id, tutor_id')
      .eq('id', groupId)
      .is('archived_at', null)
      .single();

    if (!group) {
      return NextResponse.json({ error: 'Group not found' }, { status: 404 });
    }

    if (group.tutor_id === user.id) {
      return NextResponse.json({ error: 'Tutors do not initiate private messages from this endpoint' }, { status: 400 });
    }

    const { data: membership } = await service
      .from('group_members')
      .select('status')
      .eq('group_id', groupId)
      .eq('user_id', user.id)
      .single();

    if (membership?.status !== 'approved') {
      return NextResponse.json({ error: 'You must be an approved group member to message the tutor' }, { status: 403 });
    }

    // Was there already a thread (in either participant order)? Only used to
    // decide whether to notify the tutor below.
    const { data: existing } = await service
      .from('conversations')
      .select('id')
      .or(
        `and(participant_1_id.eq.${user.id},participant_2_id.eq.${group.tutor_id}),and(participant_1_id.eq.${group.tutor_id},participant_2_id.eq.${user.id})`
      )
      .limit(1)
      .maybeSingle();

    // Open (or reuse) it through the same database function every screen uses
    // (migration 292), as the signed-in user, so the messaging rules apply here
    // too. The old insert failed outright when the pair already had a thread
    // without this group as context.
    const { data: conversationId, error } = await supabase.rpc('get_or_create_conversation', {
      p_other_id: group.tutor_id,
      p_group_context_id: groupId,
    });
    if (error || !conversationId) {
      return NextResponse.json({ error: error?.message || 'Could not open the conversation' }, { status: 403 });
    }

    if (existing) {
      return NextResponse.json({ conversationId });
    }

    // Notify tutor of the new private conversation (non-critical)
    try {
      await service.from('notifications').insert({
        user_id: group.tutor_id,
        type: 'new_message',
        title: 'New private message',
        message: 'A group member has opened a private conversation with you.',
        link: `/tutor/messages/${conversationId}`,
      });
    } catch {
      // Do not fail conversation creation if notification insert fails.
    }

    return NextResponse.json({ conversationId }, { status: 201 });
  } catch (err) {
    console.error('[POST /api/groups/[groupId]/private-message]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
