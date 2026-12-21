// /api/schedule-conflict — does something on the SIGNED-IN student's own
// schedule overlap a class or a time they are about to take?
//
//   POST { groupId }          the class's upcoming sessions vs their schedule
//   POST { start, end }       one window (a 1:1 slot) vs their schedule
//
//   -> { conflict: null | { label, start, end, type }, message: string | null }
//
// This is a HEADS-UP. Nothing that books or enrols refuses on a clash any more
// (the screen shows this first and the person decides), so a failure here must
// never stop anyone: an error answers `conflict: null` and the screen simply
// shows nothing. A parent checking a child uses /api/parent/booking/check.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { conflictMessage, findChildScheduleConflict, findGroupEnrollmentConflict } from '@/lib/services/scheduleConflict';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  const supabase = await getServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { groupId?: string; start?: string; end?: string } | null;
  const none = { conflict: null, message: null };

  try {
    const admin = getServiceClient();
    let conflict = null;

    if (body?.groupId) {
      if (!UUID.test(body.groupId)) return NextResponse.json(none);
      conflict = await findGroupEnrollmentConflict(admin, user.id, body.groupId);
    } else if (body?.start && body?.end) {
      const s = new Date(body.start);
      const e = new Date(body.end);
      if (isNaN(s.getTime()) || isNaN(e.getTime()) || e <= s) return NextResponse.json(none);
      conflict = await findChildScheduleConflict(admin, user.id, s.toISOString(), e.toISOString());
    }

    if (!conflict) return NextResponse.json(none);
    return NextResponse.json({ conflict, message: conflictMessage(conflict, { self: true }) });
  } catch (err) {
    console.error('[POST /api/schedule-conflict]', err);
    return NextResponse.json(none);
  }
}
