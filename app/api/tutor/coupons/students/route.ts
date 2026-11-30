// GET /api/tutor/coupons/students — who a scholarship can be given to.
//
// Lighter than /api/tutor/clients (no attendance maths): every student on, or
// asking to join, one of the tutor's classes, with the classes they are in and
// the classes they already pay for (a scholarship cannot change a running
// subscription — see POST /api/tutor/coupons).

import { NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { loadTutorClasses, loadTutorStudents } from '@/lib/promotions/tutorCoupons';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const supabase = await getServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const admin = getServiceClient();

    // Every class the tutor runs (free ones too: a student in a free class can
    // still be given a scholarship for a paid one).
    const { data: groups } = await admin
      .from('groups')
      .select('id, name')
      .eq('tutor_id', user.id)
      .is('archived_at', null)
      .limit(200);
    const all = ((groups ?? []) as Array<{ id: string; name: string | null }>).map((g) => ({ id: g.id, name: g.name || 'Class' }));
    const paid = await loadTutorClasses(admin, user.id);
    const students = await loadTutorStudents(admin, user.id, all.length ? all : paid);
    return NextResponse.json({ students });
  } catch (err) {
    console.error('[GET /api/tutor/coupons/students]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
