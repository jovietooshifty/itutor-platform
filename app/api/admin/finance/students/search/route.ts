// GET /api/admin/finance/students/search?q=name-or-email — up to 10 students.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  const raw = (new URL(request.url).searchParams.get('q') ?? '').trim();
  // Strip characters PostgREST's or() filter treats as syntax.
  const q = raw.replace(/[,()*%\\]/g, ' ').trim().slice(0, 60);
  if (q.length < 2) return NextResponse.json({ people: [] });
  const { data, error } = await getServiceClient()
    .from('profiles')
    .select('id, full_name, display_name, email, role')
    .in('role', ['student', 'parent'])
    .or(`full_name.ilike.%${q}%,display_name.ilike.%${q}%,email.ilike.%${q}%`)
    .order('full_name')
    .limit(10);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({
    people: ((data ?? []) as any[]).map((p) => ({ id: p.id, name: p.full_name || p.display_name || p.email, email: p.email, role: p.role })),
  });
}
