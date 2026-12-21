// GET /api/groups/ratings?ids=id1,id2,...
//
// Each class's own rating for the Explore cards: the average of
// group_reviews.rating and how many there are, for up to 100 classes.
// Same rows the class page's "Class ratings" section reads
// (/api/groups/[id]/reviews: deleted_at IS NULL), so the card and the page
// agree. Ratings are public on the class page, so no sign-in is needed here
// either; the service client is used because group_reviews is not readable
// by browsers. Classes with no ratings are left out of the answer.

import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  const ids = (req.nextUrl.searchParams.get('ids') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => UUID_RE.test(s))
    .slice(0, 100);
  if (ids.length === 0) return NextResponse.json({ ratings: {} });

  try {
    const { data, error } = await getServiceClient()
      .from('group_reviews')
      .select('group_id, rating')
      .in('group_id', ids)
      .is('deleted_at', null)
      .limit(5000);
    if (error) {
      console.error('[GET /api/groups/ratings]', error.message);
      return NextResponse.json({ ratings: {} });
    }

    const tally = new Map<string, { sum: number; n: number }>();
    for (const r of (data ?? []) as Array<{ group_id: string; rating: number | null }>) {
      const v = Number(r.rating);
      if (!Number.isFinite(v) || v <= 0) continue;
      const t = tally.get(r.group_id) ?? { sum: 0, n: 0 };
      t.sum += v;
      t.n += 1;
      tally.set(r.group_id, t);
    }

    const ratings: Record<string, { average: number; count: number }> = {};
    for (const [id, t] of tally) ratings[id] = { average: Math.round((t.sum / t.n) * 10) / 10, count: t.n };
    return NextResponse.json({ ratings });
  } catch (e: any) {
    console.error('[GET /api/groups/ratings]', e?.message ?? e);
    return NextResponse.json({ ratings: {} });
  }
}
