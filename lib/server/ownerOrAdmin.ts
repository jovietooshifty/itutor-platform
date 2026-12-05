// Signed-in caller who either owns the record or is an admin/reviewer.
//
// Some routes were locked to admins only (Dec 2026 security fix), but their
// normal callers are the record's owner: a tutor retrying a missing meeting
// link on their own booking, a tutor starting the document check on their own
// verification upload. Admin-only broke those flows; no check at all let
// anyone with an id trigger them. This allows exactly the owner or an admin.

import { NextResponse } from 'next/server';
import { getServerClient } from '@/lib/supabase/server';

export type OwnerOrAdmin =
  | { error: NextResponse; userId: null; isAdmin: false }
  | { error: null; userId: string; isAdmin: boolean };

export async function requireSignedIn(): Promise<OwnerOrAdmin> {
  const supabase = await getServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }), userId: null, isAdmin: false };
  }
  const { data: profile } = await supabase
    .from('profiles')
    .select('role, is_reviewer')
    .eq('id', user.id)
    .maybeSingle();
  const p = profile as { role?: string | null; is_reviewer?: boolean | null } | null;
  return { error: null, userId: user.id, isAdmin: p?.role === 'admin' || p?.is_reviewer === true };
}

export const forbidden = () => NextResponse.json({ error: 'Forbidden' }, { status: 403 });
