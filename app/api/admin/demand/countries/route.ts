// /api/admin/demand/countries?days=7|30|90 (omit for all time)
//
// Country demand for ad targeting (Dec 7 review): students, parents, tutors
// and paid class joins per sign-up country. Accounts are counted by when they
// were created, paid joins by when they were paid. Test accounts excluded.
// Data: marketing_country_breakdown() (migration 313). Admins and marketing.

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/middleware/adminAuth';
import { getServiceClient } from '@/lib/supabase/server';
import { isMissingSchema } from '@/lib/supabase/schemaErrors';

export const dynamic = 'force-dynamic';

interface CountryRow {
  /** ISO-2 code, or null when the account has no country (e.g. Google signups). */
  country: string | null;
  students: number;
  parents: number;
  tutors: number;
  paid_joins: number;
  active_paid: number;
}

export async function GET(req: NextRequest) {
  const { error: authError } = await requireAdmin('marketing');
  if (authError) return authError;

  const days = Number(req.nextUrl.searchParams.get('days'));
  const since = [7, 30, 90].includes(days) ? new Date(Date.now() - days * 86400000).toISOString() : null;

  const { data, error } = await getServiceClient().rpc('marketing_country_breakdown', {
    p_since: since,
    p_until: null,
  });
  if (error) {
    if (isMissingSchema(error)) return NextResponse.json({ unavailable: true });
    console.error('[admin/demand/countries] failed:', error.message);
    return NextResponse.json({ error: 'Could not load country demand' }, { status: 500 });
  }

  const rows: CountryRow[] = ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    country: (r.country as string | null) ?? null,
    students: Number(r.students ?? 0),
    parents: Number(r.parents ?? 0),
    tutors: Number(r.tutors ?? 0),
    paid_joins: Number(r.paid_joins ?? 0),
    active_paid: Number(r.active_paid ?? 0),
  }));

  return NextResponse.json({ rows }, { headers: { 'Cache-Control': 'no-store' } });
}
