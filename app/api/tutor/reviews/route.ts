// GET /api/tutor/reviews[?summary=1] — every review of the signed-in tutor, the
// one source for the Reviews page AND the Profile menu's "Reviews" row.
//
// WHY THIS EXISTS (owner, 13 Dec 2026). The Profile menu said "4.5 from 2
// reviews" while one class alone showed "4.8 from 4" on Explore. The menu read
// only the 1:1 `ratings` table, from the browser, without the soft-delete
// filter; Explore reads `group_reviews` per class. Neither was the tutor's
// total. The total is now what the marketplace ranking already uses
// (tutor_ranking_score, migration 193): the pooled mean of every live 1:1
// rating and every live group review, i.e. sum of stars / number of reviews,
// with deleted rows (deleted_at set, migrations 094 and 191) left out of both.
//
// Service role, scoped to tutor_id = caller. Student names and avatars only,
// which are already public on the review cards.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const MAX_ROWS = 1000;

type Reviewer = { full_name: string | null; display_name: string | null; avatar_url: string | null } | null;
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

export async function GET(request: NextRequest) {
  try {
    const server = await getServerClient();
    const {
      data: { user },
    } = await server.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const admin = getServiceClient();
    const tutorId = user.id;
    const summaryOnly = request.nextUrl.searchParams.get('summary') === '1';

    // ---- 1:1 ratings -------------------------------------------------------
    // deleted_at arrived in migration 191; fall back to an unfiltered read on an
    // environment without it rather than showing nothing.
    const ratingSelect = summaryOnly
      ? 'id, stars'
      : 'id, stars, comment, created_at, tutor_reply, tutor_replied_at, student:profiles!ratings_student_id_fkey(full_name, display_name, avatar_url)';
    let ratingRows: any[] = [];
    {
      const first = await admin
        .from('ratings')
        .select(ratingSelect)
        .eq('tutor_id', tutorId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(MAX_ROWS);
      if (first.error) {
        const fallback = await admin
          .from('ratings')
          .select(ratingSelect)
          .eq('tutor_id', tutorId)
          .order('created_at', { ascending: false })
          .limit(MAX_ROWS);
        if (fallback.error) {
          console.error('[GET /api/tutor/reviews] ratings:', fallback.error.message);
        }
        ratingRows = (fallback.data ?? []) as any[];
      } else {
        ratingRows = (first.data ?? []) as any[];
      }
    }

    // ---- group reviews -----------------------------------------------------
    const groupSelect = summaryOnly
      ? 'id, rating'
      : 'id, rating, comment, created_at, tutor_reply, tutor_replied_at, patience_rating, explanation_rating, class_material_rating, group_id, reviewer:profiles!group_reviews_reviewer_id_fkey(full_name, display_name, avatar_url), group:groups!group_reviews_group_id_fkey(id, name)';
    let groupRows: any[] = [];
    {
      const { data, error } = await admin
        .from('group_reviews')
        .select(groupSelect)
        .eq('tutor_id', tutorId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(MAX_ROWS);
      if (error) console.error('[GET /api/tutor/reviews] group_reviews:', error.message);
      groupRows = (data ?? []) as any[];
    }

    const oneStars = ratingRows.map((r) => Number(r.stars)).filter((n) => Number.isFinite(n) && n > 0);
    const groupStars = groupRows.map((r) => Number(r.rating)).filter((n) => Number.isFinite(n) && n > 0);
    const count = oneStars.length + groupStars.length;
    const sum = [...oneStars, ...groupStars].reduce((a, b) => a + b, 0);
    const summary = {
      count,
      average: count ? Math.round((sum / count) * 10) / 10 : null,
      groupCount: groupStars.length,
      oneOnOneCount: oneStars.length,
    };

    if (summaryOnly) return NextResponse.json({ summary });

    const oneOnOne = ratingRows.map((r) => {
      const s = one<Reviewer>(r.student);
      return {
        id: r.id as string,
        kind: '1on1' as const,
        stars: Number(r.stars) || 0,
        comment: (r.comment as string | null) ?? null,
        createdAt: r.created_at as string,
        name: s?.display_name || s?.full_name || 'A student',
        avatar: s?.avatar_url ?? null,
        about: '1:1 session',
        reply: (r.tutor_reply as string | null) ?? null,
        repliedAt: (r.tutor_replied_at as string | null) ?? null,
        categories: null,
      };
    });

    const group = groupRows.map((r) => {
      const rev = one<Reviewer>(r.reviewer);
      const g = one<{ id: string; name: string | null }>(r.group);
      const p = r.patience_rating == null ? null : Number(r.patience_rating);
      const e = r.explanation_rating == null ? null : Number(r.explanation_rating);
      const m = r.class_material_rating == null ? null : Number(r.class_material_rating);
      return {
        id: r.id as string,
        kind: 'group' as const,
        stars: Number(r.rating) || 0,
        comment: (r.comment as string | null) ?? null,
        createdAt: r.created_at as string,
        name: rev?.display_name || rev?.full_name || 'A student',
        avatar: rev?.avatar_url ?? null,
        about: g?.name || 'Class',
        reply: (r.tutor_reply as string | null) ?? null,
        repliedAt: (r.tutor_replied_at as string | null) ?? null,
        // Only when all three were given (reviews from before migration 192 have none).
        categories: p != null && e != null && m != null ? { patience: p, explanation: e, material: m } : null,
      };
    });

    return NextResponse.json({ summary, group, oneOnOne });
  } catch (err) {
    console.error('[GET /api/tutor/reviews]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
