import { NextRequest } from 'next/server';
import { authenticateUser, requireTutor } from '@/lib/api/groupAuth';
import { fail, ok } from '@/lib/api/http';
import { getServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/tutor/class-ratings — per-class rating summary for the signed-in
 * tutor's Classes list (the rating pill and its breakdown panel).
 *
 * Source: group_reviews (migration 094), with the three category columns of
 * migration 192 (patience_rating, explanation_rating, class_material_rating).
 * Soft-deleted reviews (deleted_at, migration 191) never count.
 *
 * Service client, scoped to `tutor_id = caller`: a tutor only ever sees the
 * ratings of their own classes. Read in two tiers so a database without the
 * category columns still returns the overall average.
 *
 * Shape: { classes: { [groupId]: { average, count, categoryCount, patience,
 * explanation, material } } }. `categoryCount` is how many of the reviews
 * carry category scores; reviews that predate categories count toward the
 * average and the review count only.
 */

type Row = {
  group_id: string | null;
  rating: number | null;
  patience_rating?: number | null;
  explanation_rating?: number | null;
  class_material_rating?: number | null;
};

export type ClassRatingSummary = {
  average: number | null;
  count: number;
  categoryCount: number;
  patience: number | null;
  explanation: number | null;
  material: number | null;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return round1(values.reduce((a, b) => a + b, 0) / values.length);
}

export async function GET(_req: NextRequest) {
  try {
    const user = await authenticateUser();
    if (!user) return fail('Unauthorized', 401);
    if (!(await requireTutor(user.id))) return fail('Tutor role required', 403);

    const db = getServiceClient();
    let rows: Row[] = [];
    for (const cols of [
      'group_id, rating, patience_rating, explanation_rating, class_material_rating',
      'group_id, rating',
    ]) {
      const { data, error } = await db
        .from('group_reviews')
        .select(cols)
        .eq('tutor_id', user.id)
        .is('deleted_at', null)
        .limit(5000);
      if (error) continue;
      rows = (data ?? []) as unknown as Row[];
      break;
    }

    const byGroup = new Map<string, Row[]>();
    for (const r of rows) {
      if (!r.group_id) continue;
      const list = byGroup.get(r.group_id) ?? [];
      list.push(r);
      byGroup.set(r.group_id, list);
    }

    const classes: Record<string, ClassRatingSummary> = {};
    for (const [gid, list] of byGroup) {
      const stars = list.map((r) => Number(r.rating)).filter((n) => Number.isFinite(n) && n > 0);
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
      const withCats = list.filter((r) => num(r.patience_rating) != null || num(r.explanation_rating) != null || num(r.class_material_rating) != null);
      classes[gid] = {
        average: mean(stars),
        count: stars.length,
        categoryCount: withCats.length,
        patience: mean(withCats.map((r) => num(r.patience_rating)).filter((n): n is number => n != null)),
        explanation: mean(withCats.map((r) => num(r.explanation_rating)).filter((n): n is number => n != null)),
        material: mean(withCats.map((r) => num(r.class_material_rating)).filter((n): n is number => n != null)),
      };
    }

    return ok({ classes });
  } catch (error: any) {
    return fail(error?.message ?? 'Internal server error', 500);
  }
}
