// PATCH  /api/tutor/reviews/<group|1on1>/<id>/reply  { reply }  — add or edit the public reply
// DELETE /api/tutor/reviews/<group|1on1>/<id>/reply             — remove it
//
// One reply endpoint for both kinds of review. The older
// /api/reviews/[reviewId]/reply only knows group_reviews, so a tutor's reply
// to a 1:1 rating (ratings.tutor_reply, migration 164) came back 404 and the
// Reviews page said "Your reply didn't save" every time.
//
// Only the reviewed tutor may write, and only on a live (not deleted) review.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ kind: string; id: string }> };

const MAX_REPLY = 1000;

function tableOf(kind: string): 'group_reviews' | 'ratings' | null {
  if (kind === 'group') return 'group_reviews';
  if (kind === '1on1') return 'ratings';
  return null;
}

async function authorise(kind: string, id: string) {
  const table = tableOf(kind);
  if (!table) return { error: NextResponse.json({ error: 'Unknown review type' }, { status: 400 }) } as const;

  const server = await getServerClient();
  const {
    data: { user },
  } = await server.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const;

  const admin = getServiceClient();
  const { data: review } = await admin
    .from(table)
    .select('id, tutor_id')
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle();
  // Same answer for "not yours" and "missing", so ids cannot be probed.
  if (!review || (review as { tutor_id: string }).tutor_id !== user.id) {
    return { error: NextResponse.json({ error: 'Review not found' }, { status: 404 }) } as const;
  }
  return { admin, table } as const;
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { kind, id } = await params;
    const body = (await req.json().catch(() => null)) as { reply?: unknown } | null;
    const reply = typeof body?.reply === 'string' ? body.reply.trim() : '';
    if (!reply) return NextResponse.json({ error: 'Write a reply first' }, { status: 400 });
    if (reply.length > MAX_REPLY) return NextResponse.json({ error: `Keep it to ${MAX_REPLY} characters` }, { status: 400 });

    const auth = await authorise(kind, id);
    if ('error' in auth) return auth.error;
    const now = new Date().toISOString();
    const patch: Record<string, unknown> = { tutor_reply: reply, tutor_replied_at: now };
    if (auth.table === 'group_reviews') patch.updated_at = now;

    const { error } = await auth.admin.from(auth.table).update(patch).eq('id', id);
    if (error) {
      console.error('[PATCH tutor review reply]', error.message);
      return NextResponse.json({ error: 'Could not save the reply' }, { status: 500 });
    }
    return NextResponse.json({ ok: true, reply, repliedAt: now });
  } catch (err) {
    console.error('[PATCH tutor review reply]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { kind, id } = await params;
    const auth = await authorise(kind, id);
    if ('error' in auth) return auth.error;
    const patch: Record<string, unknown> = { tutor_reply: null, tutor_replied_at: null };
    if (auth.table === 'group_reviews') patch.updated_at = new Date().toISOString();

    const { error } = await auth.admin.from(auth.table).update(patch).eq('id', id);
    if (error) {
      console.error('[DELETE tutor review reply]', error.message);
      return NextResponse.json({ error: 'Could not delete the reply' }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[DELETE tutor review reply]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
