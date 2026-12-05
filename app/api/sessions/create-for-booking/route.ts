import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { pinSessionToCommunity } from '@/lib/subject-communities';
import { createSessionForBooking } from '@/lib/services/sessionService';
import { forbidden, requireSignedIn } from '@/lib/server/ownerOrAdmin';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  // The booking's tutor or student (the tutor booking page retries a missing
  // meeting link here), or an admin.
  const auth = await requireSignedIn();
  if (auth.error) return auth.error;

  try {
    const { booking_id } = await request.json();
    
    if (!booking_id) {
      return NextResponse.json(
        { error: 'booking_id required' },
        { status: 400 }
      );
    }

    if (!auth.isAdmin) {
      const { data: booking } = await getServiceClient()
        .from('bookings')
        .select('tutor_id, student_id')
        .eq('id', String(booking_id))
        .maybeSingle();
      const b = booking as { tutor_id: string; student_id: string } | null;
      if (!b) return NextResponse.json({ error: 'Not found' }, { status: 404 });
      if (b.tutor_id !== auth.userId && b.student_id !== auth.userId) return forbidden();
    }

    const session = await createSessionForBooking(booking_id);

    // If this is a community session, pin it and post system message
    const communityId = (session as { community_id?: string }).community_id;
    if (communityId && session.scheduled_end_at) {
      const admin = getServiceClient();
      await pinSessionToCommunity(admin, communityId, session.id, session.scheduled_end_at);
    }

    return NextResponse.json({ session }, { status: 200 });
  } catch (error) {
    console.error('Error creating session:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to create session' },
      { status: 500 }
    );
  }
}
