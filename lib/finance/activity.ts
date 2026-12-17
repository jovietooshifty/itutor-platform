// Finance activity log writer. Server only.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { FinanceActor } from './access';

type Admin = SupabaseClient<any, 'public', any>;

export type ActivityEntry = {
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  note?: string | null;
};

/**
 * Writes one activity row. Throws on failure: a change that cannot be logged
 * is reported to the admin rather than passing silently.
 */
export async function logFinanceActivity(
  admin: Admin,
  actor: FinanceActor | null,
  entry: ActivityEntry
): Promise<void> {
  const { error } = await admin.from('fin_activity_log').insert({
    actor_id: actor?.id ?? null,
    actor_email: actor?.email ?? (actor ? null : 'system'),
    action: entry.action,
    entity_type: entry.entityType ?? null,
    entity_id: entry.entityId ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    note: entry.note ?? null,
  });
  if (error) throw new Error(`Activity log write failed: ${error.message}`);
}
