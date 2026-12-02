// /api/messages/blocks — who the signed-in user has blocked (migration 304).
//
//   GET                       { blocked: [{ id, name, avatar, since }] }
//   POST   { userId }         block them
//   DELETE { userId }         unblock them
//
// A block in either direction stops new messages between the two accounts
// (trigger messages_block_guard). It never removes a message or conversation,
// cancels a class or refunds a payment.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { isMissingTable, NOT_SWITCHED_ON, UUID_RE } from '@/lib/messaging/safety';

export const dynamic = 'force-dynamic';

async function me() {
  const supabase = await getServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

export async function GET() {
  const user = await me();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const admin = getServiceClient();
  const { data, error } = await admin
    .from('message_blocks')
    .select('blocked_id, created_at, profile:profiles!message_blocks_blocked_id_fkey(full_name, display_name, avatar_url)')
    .eq('blocker_id', user.id)
    .order('created_at', { ascending: false });
  if (error) {
    if (isMissingTable(error)) return NextResponse.json({ blocked: [], available: false });
    console.error('[GET /api/messages/blocks]', error);
    return NextResponse.json({ error: 'Could not load blocked people.' }, { status: 500 });
  }
  return NextResponse.json({
    available: true,
    blocked: (data ?? []).map((r: any) => ({
      id: r.blocked_id,
      name: r.profile?.display_name || r.profile?.full_name || 'Someone',
      avatar: r.profile?.avatar_url ?? null,
      since: r.created_at,
    })),
  });
}

async function readUserId(req: NextRequest): Promise<string | null> {
  const fromQuery = new URL(req.url).searchParams.get('userId');
  if (fromQuery) return fromQuery;
  try {
    const body = await req.json();
    return typeof body?.userId === 'string' ? body.userId : null;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  const user = await me();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = await readUserId(req);
  if (!userId || !UUID_RE.test(userId) || userId === user.id) {
    return NextResponse.json({ error: 'Choose someone to block.' }, { status: 400 });
  }
  const admin = getServiceClient();
  const { data: target } = await admin.from('profiles').select('id, role').eq('id', userId).maybeSingle();
  if (!target) return NextResponse.json({ error: 'That account could not be found.' }, { status: 404 });
  if ((target as { role?: string }).role === 'admin') {
    return NextResponse.json({ error: 'iTutor support can’t be blocked. Report the message instead.' }, { status: 400 });
  }
  const { error } = await admin
    .from('message_blocks')
    .upsert({ blocker_id: user.id, blocked_id: userId }, { onConflict: 'blocker_id,blocked_id', ignoreDuplicates: true });
  if (error) {
    if (isMissingTable(error)) return NextResponse.json({ error: NOT_SWITCHED_ON }, { status: 503 });
    console.error('[POST /api/messages/blocks]', error);
    return NextResponse.json({ error: 'Could not block them. Try again.' }, { status: 500 });
  }
  return NextResponse.json({ blocked: true });
}

export async function DELETE(req: NextRequest) {
  const user = await me();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = await readUserId(req);
  if (!userId || !UUID_RE.test(userId)) return NextResponse.json({ error: 'Choose someone to unblock.' }, { status: 400 });
  const { error } = await getServiceClient()
    .from('message_blocks')
    .delete()
    .eq('blocker_id', user.id)
    .eq('blocked_id', userId);
  if (error) {
    if (isMissingTable(error)) return NextResponse.json({ error: NOT_SWITCHED_ON }, { status: 503 });
    console.error('[DELETE /api/messages/blocks]', error);
    return NextResponse.json({ error: 'Could not unblock them. Try again.' }, { status: 500 });
  }
  return NextResponse.json({ blocked: false });
}
