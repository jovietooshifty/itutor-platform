import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { pinSessionToCommunity } from '@/lib/subject-communities';
import { createSessionForBooking } from '@/lib/services/sessionService';
import { requireAdmin } from '@/lib/middleware/adminAuth';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const authResult = await requireAdmin(request);
  if (authResult instanceof NextResponse) return authResult;

  try {
    const { booking_id } = await request.json();
    
    if (!booking_id) {
      return NextResponse.json(
        { error: 'booking_id required' },
        { status: 400 }
      );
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
