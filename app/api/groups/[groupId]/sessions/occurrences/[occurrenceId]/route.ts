import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { resolveGroupActor, auditAdminOverride } from '@/lib/auth/groupAccess';

type Params = { params: Promise<{ groupId: string; occurrenceId: string }> };

export const dynamic = 'force-dynamic';

// DELETE — cancel (delete) a single session occurrence
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { groupId, occurrenceId } = await params;
    const supabase = await getServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const service = getServiceClient();

    // Verify the tutor owns this group (superadmins may act as the tutor)
    const actor = await resolveGroupActor({ groupId, userId: user.id, email: user.email });
    if (actor.notFound) return NextResponse.json({ error: 'Group not found' }, { status: 404 });
    if (!actor.authorized) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    // Try deleting as an occurrence first
    // Scoped to THIS class: the ownership check above is on groupId, so an
    // occurrence id from another tutor's class must not be deletable through
    // it. The !inner join filters on the session's class.
    const { data: occurrence } = await service
      .from('group_session_occurrences')
      .select('id, scheduled_start_at, session:group_sessions!inner(group_id)')
      .eq('id', occurrenceId)
      .eq('session.group_id', groupId)
      .maybeSingle();

    if (occurrence) {
      // A session that has started is history: deleting it would also delete
      // its attendance (ON DELETE CASCADE). The Sessions tab no longer offers
      // Cancel on one; this holds for any other caller too.
      const startMs = new Date((occurrence as any).scheduled_start_at ?? '').getTime();
      if (Number.isFinite(startMs) && startMs <= Date.now()) {
        return NextResponse.json(
          { error: 'This session has already started, so it can’t be cancelled.' },
          { status: 409 }
        );
      }
      const { error } = await service
        .from('group_session_occurrences')
        .delete()
        .eq('id', occurrenceId);
      if (error) throw error;
      await auditAdminOverride(actor, 'session.occurrence.delete', { occurrenceId });
      return NextResponse.json({ success: true });
    }

    // Fallback: the ID is a group_sessions.id (session with no occurrences yet)
    const { data: session } = await service
      .from('group_sessions')
      .select('id, group_id')
      .eq('id', occurrenceId)
      .eq('group_id', groupId)
      .maybeSingle();

    if (session) {
      const { error } = await service
        .from('group_sessions')
        .delete()
        .eq('id', occurrenceId);
      if (error) throw error;
      await auditAdminOverride(actor, 'session.occurrence.delete', { sessionId: occurrenceId });
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  } catch (err) {
    console.error('[DELETE /api/groups/[groupId]/sessions/occurrences/[occurrenceId]]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
