// GET /api/admin/marketing/activity?view=tutors|classes
//
// Class and tutor activity for the marketing admin (Marketing Admin Account
// Spec). Read-only: this route has no write handler, and the page that calls
// it has no archive, restore, edit or delete control.
//
// The rules (active / inactive / draft, archive reason, active tutor) live in
// the database functions from migration 308, so the numbers here and any SQL
// check of them agree. Filtering and sorting happen in the browser: the full
// lists are a few hundred rows.

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/middleware/adminAuth';
import { getServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { error: authError } = await requireAdmin('marketing');
  if (authError) return authError;

  const view = req.nextUrl.searchParams.get('view') === 'classes' ? 'classes' : 'tutors';
  const service = getServiceClient();

  const fn = view === 'classes' ? 'marketing_class_activity' : 'marketing_tutor_activity';
  const { data, error } = await service.rpc(fn);

  if (error) {
    console.error(`[marketing/activity] ${fn} failed:`, error.message);
    const missing = error.code === 'PGRST202' || error.code === '42883';
    return NextResponse.json(
      { error: missing ? 'Activity is not set up yet (migration 308).' : 'Could not load activity.' },
      { status: missing ? 503 : 500 }
    );
  }

  return NextResponse.json(
    { view, rows: data ?? [], generatedAt: new Date().toISOString() },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
