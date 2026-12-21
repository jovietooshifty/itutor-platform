import { NextRequest, NextResponse } from 'next/server';
import { authenticateUser, requireGroupOwner } from '@/lib/api/groupAuth';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { createMeeting } from '@/lib/services/videoProviders';
import { isLinkStillValid, linkExpiresAt, liveClassLink, isClassLinkExpired } from '@/lib/utils/meetingLink';
import { readClassLinkState, canSeeClassLink } from '@/lib/classes/classLinkState';
import type { Session, VideoProvider } from '@/lib/types/sessions';

type Params = { params: Promise<{ groupId: string }> };

export const dynamic = 'force-dynamic';

/**
 * Custom mode's answer to "give me the join link": the tutor's own link, or a
 * plain explanation of why there is none. It never falls back to minting a Meet
 * link — a tutor who chose their own room has said students should not land in
 * a different one.
 */
function customLinkResponse(link: string | null) {
  if (link) return NextResponse.json({ join_url: link, cached: true, mode: 'custom' });
  return NextResponse.json(
    {
      error: "This class uses your own class link, but none is saved yet. Add it on the class's Sessions tab.",
      code: 'no_class_link',
    },
    { status: 422 },
  );
}

// GET — the class link, for the tutor, a superadmin acting as tutor, or a
// student enrolled in the class. canSeeClassLink is the one rule every surface
// uses; the check this replaced looked only at group_members, so a student who
// enrolled by paying (group_enrollments only, no group_members row) was told
// Forbidden by their own class's Join button.
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const supabase = await getServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { groupId } = await params;
    const service = getServiceClient();

    const state = await readClassLinkState(service, groupId);
    const allowed = await canSeeClassLink(
      service,
      { userId: user.id, email: user.email },
      { groupId, tutorId: state.tutorId },
    );
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // An expired generated link is not handed out: after its 30 days the
    // tutor generates a new one. 404 (not 410) because every student poller
    // already treats 404 as "no link any more" and greys Join out.
    const live = liveClassLink(state);
    if (!live) {
      if (isClassLinkExpired(state)) {
        return NextResponse.json(
          { error: "This class's link has expired. Your tutor needs to generate a new one.", code: 'link_expired' },
          { status: 404 },
        );
      }
      return NextResponse.json({ error: "Your tutor hasn't shared the class link yet." }, { status: 404 });
    }

    const expiresAt = state.mode === 'generated' ? linkExpiresAt(state.generatedAt) : null;
    return NextResponse.json({ join_url: live, expires_at: expiresAt ? expiresAt.toISOString() : null });
  } catch (err) {
    console.error('[GET meeting-link]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// POST /api/groups/[groupId]/meeting-link — the tutor's Join, and Generate link.
//
// Custom mode: returns the tutor's own link as it is. No provider is checked
// and nothing is generated — ever.
//
// Generated mode: returns the current link if it was generated less than 30
// days ago. With no current link (none yet, or expired) a new one is made ONLY
// when the body says { "generate": true } — the tutor pressing Generate link.
// A plain Join gets 409 link_needs_generating instead, so no click other than
// Generate link ever makes a new room. Stored on
// groups.meeting_link + the generated-at timestamp groups.meeting_link_generated_at
// (migration 188). If that column doesn't exist yet, falls back to reusing any
// stored link.
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await authenticateUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { groupId } = await params;
    const isOwner = await requireGroupOwner(groupId, user.id);
    if (!isOwner) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const service = getServiceClient();

    // Tolerant read: on a database without migration 262 there is no mode
    // column and every class is in 'generated' mode, which is what they all
    // were before it. See lib/classes/classLinkState.ts.
    const state = await readClassLinkState(service, groupId);
    if (!state.found || !state.tutorId) {
      return NextResponse.json({ error: 'Class not found' }, { status: 404 });
    }

    if (state.mode === 'custom') return customLinkResponse(state.link);

    // Reuse the current link for 30 days from when it was generated. When the
    // generated-at timestamp is missing (pre-migration rows) keep reusing any
    // stored link rather than asking for a new one.
    const stillValid = state.generatedAt ? isLinkStillValid(state.generatedAt) : Boolean(state.link);
    if (state.link && stillValid) {
      const exp = linkExpiresAt(state.generatedAt);
      return NextResponse.json({
        join_url: state.link,
        cached: true,
        mode: 'generated',
        generated_at: state.generatedAt,
        expires_at: exp ? exp.toISOString() : null,
      });
    }

    // No current link. Only Generate link makes one.
    const body = await req.json().catch(() => ({}));
    if (body?.generate !== true) {
      const expired = isClassLinkExpired(state);
      return NextResponse.json(
        {
          error: expired
            ? "This class's meeting link has expired. Generate a new one — it will be used for the next 30 days."
            : "This class doesn't have a meeting link yet. Generate one — it will be used for the next 30 days.",
          code: 'link_needs_generating',
          expired,
        },
        { status: 409 },
      );
    }

    // The meeting is hosted on the CLASS'S TUTOR's account, not the caller's.
    // requireGroupOwner also admits a superadmin acting as tutor, and minting
    // on their account would put the admin's Google identity on a room every
    // student of the class then joins — and leave the class dependent on an
    // account that has nothing to do with it.
    const tutorId = state.tutorId;
    const actingForTutor = tutorId !== user.id;

    // Class links are generated with Google Meet only. Zoom isn't connected
    // on this platform, so a Zoom row (if one exists) is never used here.
    const { data: connection } = await service
      .from('tutor_video_provider_connections')
      .select('provider, connection_status, is_active')
      .eq('tutor_id', tutorId)
      .eq('provider', 'google_meet')
      .eq('is_active', true)
      .eq('connection_status', 'connected')
      .maybeSingle();

    if (!connection) {
      return NextResponse.json(
        {
          error: actingForTutor
            ? "This class's tutor hasn't connected Google Meet, so a meeting link can't be generated for them."
            : "Google Meet isn't connected. Go to Settings → Video Setup to connect Google Meet, then generate the link.",
        },
        { status: 422 }
      );
    }

    const provider: VideoProvider = 'google_meet';
    const now = new Date();

    const sessionForMeeting = {
      id: `group-${groupId}-meeting`,
      booking_id: '',
      tutor_id: tutorId,
      student_id: '',
      provider,
      meeting_external_id: null,
      join_url: null,
      scheduled_start_at: now.toISOString(),
      scheduled_end_at: new Date(now.getTime() + 60 * 60000).toISOString(),
      duration_minutes: 60,
      no_show_wait_minutes: 10,
      min_payable_minutes: 30,
      meeting_created_at: null,
      meeting_started_at: null,
      meeting_ended_at: null,
      tutor_marked_no_show_at: null,
      status: 'SCHEDULED',
      charge_scheduled_at: now.toISOString(),
      charged_at: null,
    } as unknown as Session;

    let meetingInfo: Awaited<ReturnType<typeof createMeeting>>;
    try {
      meetingInfo = await createMeeting(sessionForMeeting);
    } catch (tokenErr: any) {
      // A superadmin acting as tutor can't reconnect on the tutor's behalf:
      // /connect requires the tutor role, and would bind the admin's own
      // account even if it didn't. Say what has to happen instead.
      if (actingForTutor) {
        return NextResponse.json(
          {
            error: "This class's tutor needs to reconnect Google Meet before a link can be generated.",
          },
          { status: 422 },
        );
      }
      // Any failure generating the meeting link means the provider needs
      // reconnecting. The reconnect comes back to this class's Sessions tab —
      // where the tutor pressed Join — rather than to the class's first tab,
      // and the path is encoded so its ?tab= survives as part of `from`.
      const from = encodeURIComponent(`/tutor/classes/${groupId}?tab=sessions`);
      const connectPath = '/api/auth/google/connect';
      return NextResponse.json(
        { error: 'token_expired', reconnectUrl: `${connectPath}?from=${from}` },
        { status: 401 }
      );
    }

    const joinUrl = meetingInfo.join_url;

    if (!joinUrl) {
      return NextResponse.json({ error: 'Meeting provider returned no link' }, { status: 500 });
    }

    // Persist the link + generated-at so students can read it and the 30-day
    // reuse window is anchored.
    const nowIso = new Date().toISOString();

    if (state.modeColumn) {
      // Conditional on the class still being in generated mode. Minting a
      // meeting takes a provider round trip, and a tutor who switched the class
      // to their own link in that window must not have it overwritten by a Meet
      // link they have just said they don't want. Every database with the mode
      // column (262) also has meeting_link_generated_at (188).
      const saved = await service
        .from('groups')
        .update({ meeting_link: joinUrl, meeting_link_generated_at: nowIso })
        .eq('id', groupId)
        .eq('meeting_link_mode', 'generated')
        .select('id');
      if (saved.error) {
        console.error('[POST meeting-link] failed to persist meeting_link', saved.error);
        return NextResponse.json({ error: 'Failed to save meeting link' }, { status: 500 });
      }
      if ((saved.data ?? []).length === 0) {
        // Nothing matched: the class switched to custom mode meanwhile. The
        // tutor's own link is the answer now; the minted meeting is discarded.
        const latest = await readClassLinkState(service, groupId);
        if (!latest.found) return NextResponse.json({ error: 'Class not found' }, { status: 404 });
        if (latest.mode === 'custom') return customLinkResponse(latest.link);
        // Back in generated mode with no row matched is not a state we can
        // explain; don't hand out a link nobody else will see.
        return NextResponse.json({ error: 'Failed to save meeting link' }, { status: 500 });
      }
      return NextResponse.json({ join_url: joinUrl, cached: false, mode: 'generated', generated_at: nowIso, expires_at: linkExpiresAt(nowIso)?.toISOString() ?? null });
    }

    // No mode column (pre-262), so no custom mode to race with.
    // meeting_link_generated_at may not exist yet either; supabase-js returns an
    // { error } object (it does NOT throw), so check .error explicitly and fall
    // back to saving just the link — otherwise the link is silently never
    // persisted and students never receive it.
    const withTs = await service
      .from('groups')
      .update({ meeting_link: joinUrl, meeting_link_generated_at: nowIso })
      .eq('id', groupId);
    if (withTs.error) {
      const baseSave = await service.from('groups').update({ meeting_link: joinUrl }).eq('id', groupId);
      if (baseSave.error) {
        console.error('[POST meeting-link] failed to persist meeting_link', baseSave.error);
        return NextResponse.json({ error: 'Failed to save meeting link' }, { status: 500 });
      }
    }

    return NextResponse.json({ join_url: joinUrl, cached: false, mode: 'generated', generated_at: nowIso, expires_at: linkExpiresAt(nowIso)?.toISOString() ?? null });
  } catch (error: any) {
    console.error('[POST /api/groups/[groupId]/meeting-link]', error);
    return NextResponse.json({ error: error?.message ?? 'Failed to generate meeting link' }, { status: 500 });
  }
}
