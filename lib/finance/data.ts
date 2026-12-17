// Shared reads for Finance (new) API routes. Server only.

import type { SupabaseClient } from '@supabase/supabase-js';

type Admin = SupabaseClient<any, 'public', any>;

/** Statuses that count as a live subscription on the Subscriptions page. */
export const ACTIVE_SUB_STATUSES = ['active', 'trialing', 'past_due'] as const;

export type ProfileName = { id: string; name: string; email: string | null };

export async function loadNames(admin: Admin, ids: Array<string | null | undefined>) {
  const unique = Array.from(new Set(ids.filter((x): x is string => !!x)));
  const map = new Map<string, ProfileName>();
  for (let i = 0; i < unique.length; i += 200) {
    const chunk = unique.slice(i, i + 200);
    const { data, error } = await admin
      .from('profiles')
      .select('id, full_name, display_name, email')
      .in('id', chunk);
    if (error) throw new Error(`Could not load names: ${error.message}`);
    for (const p of (data ?? []) as any[]) {
      map.set(p.id, {
        id: p.id,
        name: p.full_name || p.display_name || p.email || 'Unknown',
        email: p.email ?? null,
      });
    }
  }
  return map;
}

export async function loadActiveSubscriptions(admin: Admin) {
  const { data, error } = await admin
    .from('fin_subscriptions')
    .select('*')
    .in('status', ACTIVE_SUB_STATUSES as unknown as string[])
    .order('current_period_end', { ascending: true, nullsFirst: false });
  if (error) throw new Error(`Could not load subscriptions: ${error.message}`);
  return (data ?? []) as any[];
}

export async function readJson(request: Request): Promise<any> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
