import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { createMeeting } from '@/lib/services/videoProviders';
import { requireAdmin } from '@/lib/middleware/adminAuth';
import type { Session } from '@/lib/types/sessions';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const authResult = await requireAdmin(request);
  if (authResult instanceof NextResponse) return authResult;

  try {
    const supabase = getServiceClient();

    const { data: sessions, error: fetchError } = await supabase
      .from('sessions')
      .select('*')
      .is('join_url', null)
      .gt('scheduled_start_at', new Date().toISOString())
      .order('scheduled_start_at', { ascending: true });

    if (fetchError) throw new Error('Failed to fetch sessions');

    if (!sessions || sessions.length === 0) {
      return NextResponse.json({ message: 'No sessions need meeting links', count: 0 });
    }

    const results = { success: 0, failed: 0, errors: [] as { session_id: string; error: string }[] };

    for (const session of sessions) {
      try {
        const meetingInfo = await createMeeting(session as Session);
        const { error: updateError } = await supabase
          .from('sessions')
          .update({
            meeting_external_id: meetingInfo.meeting_external_id,
            join_url: meetingInfo.join_url,
            meeting_created_at: meetingInfo.meeting_created_at,
          })
          .eq('id', session.id);
        if (updateError) throw updateError;
        results.success++;
      } catch (err) {
        results.failed++;
        results.errors.push({ session_id: session.id, error: err instanceof Error ? err.message : 'Unknown error' });
      }
    }

    return NextResponse.json({
      message: 'Meeting creation complete',
      total: sessions.length,
      success: results.success,
      failed: results.failed,
      errors: results.errors,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to create meetings' },
      { status: 500 }
    );
  }
}
