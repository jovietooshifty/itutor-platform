/**
 * POST /api/student/invite-shared
 *
 * Records the first time the signed-in user tapped a share button for their
 * invite link, which ticks "Invite a friend" on Student Home (owner, 1 Dec
 * 2026). Set once and never moved. Needs migration 303; until it is applied
 * the update fails and this answers { recorded: false } rather than an error,
 * so a share never shows a failure.
 */
import { NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';

export async function POST() {
  try {
    const server = await getServerClient();
    const {
      data: { user },
    } = await server.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { error } = await getServiceClient()
      .from('profiles')
      .update({ invite_shared_at: new Date().toISOString() })
      .eq('id', user.id)
      .is('invite_shared_at', null);
    if (error) {
      console.warn('[POST /api/student/invite-shared]', error.message);
      return NextResponse.json({ recorded: false });
    }
    return NextResponse.json({ recorded: true });
  } catch (err) {
    console.error('[POST /api/student/invite-shared]', err);
    return NextResponse.json({ recorded: false });
  }
}
