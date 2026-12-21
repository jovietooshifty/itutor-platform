// GET/PATCH /api/tutor/feedback-settings — the tutor's own "I give feedback"
// switch (profiles.accepts_feedback_requests, migration 320).
//
// GET answers { accepts: boolean | null }. null means the column does not exist
// in this environment: the caller treats that as "on" and hides the switch
// rather than offering one that cannot save.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

async function tutorId(): Promise<string | null> {
  const server = await getServerClient();
  const {
    data: { user },
  } = await server.auth.getUser();
  if (!user) return null;
  const { data } = await getServiceClient().from('profiles').select('role').eq('id', user.id).maybeSingle();
  return (data as { role?: string } | null)?.role === 'tutor' ? user.id : null;
}

export async function GET() {
  try {
    const id = await tutorId();
    if (!id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { data, error } = await getServiceClient()
      .from('profiles')
      .select('accepts_feedback_requests')
      .eq('id', id)
      .maybeSingle();
    if (error) return NextResponse.json({ accepts: null });
    const v = (data as { accepts_feedback_requests?: boolean | null } | null)?.accepts_feedback_requests;
    return NextResponse.json({ accepts: typeof v === 'boolean' ? v : null });
  } catch (err) {
    console.error('[GET /api/tutor/feedback-settings]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const id = await tutorId();
    if (!id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const body = (await request.json().catch(() => null)) as { accepts?: unknown } | null;
    if (typeof body?.accepts !== 'boolean') {
      return NextResponse.json({ error: 'accepts must be true or false' }, { status: 400 });
    }
    const { error } = await getServiceClient()
      .from('profiles')
      .update({ accepts_feedback_requests: body.accepts })
      .eq('id', id);
    if (error) {
      console.error('[PATCH /api/tutor/feedback-settings]', error);
      return NextResponse.json({ error: 'Could not save' }, { status: 500 });
    }
    return NextResponse.json({ accepts: body.accepts });
  } catch (err) {
    console.error('[PATCH /api/tutor/feedback-settings]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
