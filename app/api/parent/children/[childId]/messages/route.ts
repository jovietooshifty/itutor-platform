// GET /api/parent/children/[childId]/messages — the read-only thread (§9.4, §10.8).
//
// Migration 225 already grants the parent a direct RLS read. This route exists so
// the boundaries are enforced in one auditable place rather than depending on a
// policy the caller might bypass with a service client elsewhere, and so the
// response can carry the disclosure metadata the UI must show.
//
// THE THREE BOUNDARIES, RE-ASSERTED HERE
//   tutor threads only        a parent cannot read their child's peer DMs
//   from the link date only   anything older stays private, permanently
//   read only                 there is no POST on this route, by design
//
// It also returns `childKnows: true` unconditionally — not as data, as a
// reminder. The parent's view must state that the child can see they have access
// (§9.4), and a UI that forgets to say it turns open oversight into covert
// monitoring.

import { NextRequest, NextResponse } from 'next/server';
import { ParentAccessError, requireParentContext, requireParentChild } from '@/lib/server/parentAccess';

// Since the messaging rebuild (migration 296) this route returns the THREAD
// LIST only. The thread list comes from get_child_tutor_threads, run AS THE
// PARENT, so migration 225's rules are applied by the database rather than
// re-implemented here. The messages themselves are read page by page with
// get_messages (same rules), attachments through /api/messages/attachment.

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ childId: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const { admin, serverClient, parentProfile } = await requireParentContext();
    const { childId } = await params;
    await requireParentChild(parentProfile.id, childId);

    const { data: link } = await admin
      .from('parent_child_links')
      .select('created_at')
      .eq('parent_id', parentProfile.id)
      .eq('child_id', childId)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    const linkedAt = (link as { created_at: string } | null)?.created_at ?? null;
    if (!linkedAt) return NextResponse.json({ threads: [], readOnly: true, childKnows: true, since: null });

    // Boundaries 1-3, applied by the database as this parent.
    const { data: rows, error } = await serverClient.rpc('get_child_tutor_threads', { p_child_id: childId });
    if (error) throw error;
    const convRows = (rows ?? []) as Array<{
      conversation_id: string;
      tutor_id: string;
      tutor_name: string;
      tutor_avatar_url: string | null;
      visible_count: number;
      last_visible_at: string | null;
      last_visible_text: string | null;
    }>;

    // Every teacher the child is CONNECTED to, not only those they have
    // messaged: the parent's view is "who teaches my child", and the feedback
    // screens use this list too.
    const { data: mems } = await admin.from('group_members').select('group_id').eq('user_id', childId);
    const groupIds = [
      ...new Set(((mems ?? []) as Array<{ group_id: string | null }>).map((m) => m.group_id).filter(Boolean)),
    ] as string[];
    const { data: groupRows } = groupIds.length
      ? await admin.from('groups').select('tutor_id').in('id', groupIds)
      : { data: [] as Array<{ tutor_id: string | null }> };
    const { data: bookingRows } = await admin.from('bookings').select('tutor_id').eq('student_id', childId).limit(200);
    const connectedTutorIds = new Set<string>();
    for (const g of (groupRows ?? []) as Array<{ tutor_id: string | null }>) if (g.tutor_id) connectedTutorIds.add(g.tutor_id);
    for (const b of (bookingRows ?? []) as Array<{ tutor_id: string | null }>) if (b.tutor_id) connectedTutorIds.add(b.tutor_id);

    type Thread = {
      id: string;
      conversationId: string | null;
      tutorId: string;
      tutorName: string;
      tutorAvatar: string | null;
      messageCount: number;
      lastMessageAt: string | null;
      lastMessagePreview: string | null;
    };
    // One card per TEACHER (a pair may have two old threads: keep the busier).
    const byTutor = new Map<string, Thread>();
    for (const r of convRows) {
      const prev = byTutor.get(r.tutor_id);
      if (prev && (prev.lastMessageAt ?? '') >= (r.last_visible_at ?? '')) continue;
      byTutor.set(r.tutor_id, {
        id: r.conversation_id,
        conversationId: r.conversation_id,
        tutorId: r.tutor_id,
        tutorName: r.tutor_name,
        tutorAvatar: r.tutor_avatar_url,
        messageCount: r.visible_count,
        lastMessageAt: r.last_visible_at,
        lastMessagePreview: r.last_visible_text,
      });
    }

    const missing = [...connectedTutorIds].filter((id) => !byTutor.has(id));
    if (missing.length) {
      const { data: others } = await admin
        .from('profiles')
        .select('id, full_name, display_name, avatar_url, role')
        .in('id', missing);
      for (const p of (others ?? []) as Array<{ id: string; full_name: string | null; display_name: string | null; avatar_url: string | null; role: string | null }>) {
        if (p.role !== 'tutor') continue;
        byTutor.set(p.id, {
          // No thread yet still needs a stable key for the UI.
          id: `tutor:${p.id}`,
          conversationId: null,
          tutorId: p.id,
          tutorName: p.display_name || p.full_name || 'Tutor',
          tutorAvatar: p.avatar_url ?? null,
          messageCount: 0,
          lastMessageAt: null,
          lastMessagePreview: null,
        });
      }
    }

    // Teachers with something to read first, newest first, then by name.
    const threads = [...byTutor.values()].sort((a, b) => {
      if ((a.messageCount > 0) !== (b.messageCount > 0)) return a.messageCount > 0 ? -1 : 1;
      if (a.lastMessageAt !== b.lastMessageAt) return (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '');
      return a.tutorName.localeCompare(b.tutorName);
    });

    return NextResponse.json({
      threads,
      // Boundary 3 is structural: this route has no POST and send_message
      // refuses a parent in a child's thread.
      readOnly: true,
      // §9.4 — the parent is told the child knows.
      childKnows: true,
      since: linkedAt,
    });
  } catch (err) {
    if (err instanceof ParentAccessError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[GET /api/parent/children/[childId]/messages]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
