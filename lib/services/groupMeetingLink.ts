// =====================================================
// GROUP (Groups/Lessons) MEETING LINK — for the older series/occurrence routes
// =====================================================
// A class has ONE link, groups.meeting_link (see lib/classes/classLinkState.ts
// and POST /api/groups/[id]/meeting-link):
//
//  - custom:    the tutor's own pasted link. Returned exactly as saved. It
//               never expires and is never replaced.
//  - generated: made when the tutor presses Generate link, used for 30 days,
//               then expired until the tutor generates a new one.
//
// These series routes used to mint their own Meet / Zoom room per
// group_sessions row, and silently re-mint it after 30 days. That broke "the
// tutor generates the link, and everyone uses that one link", so they now hand
// out the class link or explain why there isn't one. Nothing here creates a
// meeting.

import { getServiceClient } from '@/lib/supabase/server';
import { readClassLinkState } from '@/lib/classes/classLinkState';
import { liveClassLink, isClassLinkExpired } from '@/lib/utils/meetingLink';

export type SeriesLinkResult =
  | { ok: true; join_url: string; provider: string | null; meeting_external_id: string | null; cached: boolean }
  | { ok: false; status: number; error: string };

/**
 * The class link for a Join from one of the series/occurrence routes.
 * `tutorId`, `sessionId` and `occurrenceId` are accepted for the callers'
 * existing signatures; the link is per class, so they don't change the answer.
 */
export async function resolveSeriesMeetingLink(opts: {
  groupId: string;
  tutorId: string;
  sessionId?: string | null;
  occurrenceId?: string | null;
}): Promise<SeriesLinkResult> {
  const classLink = await readClassLinkState(getServiceClient(), opts.groupId);
  if (!classLink.found) return { ok: false, status: 404, error: 'Class not found' };

  if (classLink.mode === 'custom') {
    if (classLink.link) {
      return { ok: true, join_url: classLink.link, provider: 'custom', meeting_external_id: null, cached: true };
    }
    return {
      ok: false,
      status: 422,
      error: "This class uses your own class link, but none is saved yet. Add it on the class's Sessions tab.",
    };
  }

  const live = liveClassLink(classLink);
  if (live) {
    return { ok: true, join_url: live, provider: null, meeting_external_id: null, cached: true };
  }
  return {
    ok: false,
    status: 409,
    error: isClassLinkExpired(classLink)
      ? "This class's meeting link has expired. The tutor needs to generate a new one on the class's Sessions tab."
      : "This class doesn't have a meeting link yet. The tutor needs to generate one on the class's Sessions tab.",
  };
}
