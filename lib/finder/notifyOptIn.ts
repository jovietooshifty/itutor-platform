/**
 * The Finder's "Notify me" opt-in, in one place.
 *
 * Flips `demand_signals.notify_optin` on the account's latest Finder run.
 * Called by POST /api/finder/notify-me (a signed-in tap) and by
 * GET /find/claim?notify=1, which is where an anonymous visitor who pressed
 * "Notify me" lands once their new account exists. Before the claim did this,
 * the request was lost at signup: the visitor arrived on their matches with
 * the alert still off and had to press "Notify me" a second time (Liam,
 * 6 Dec 2026).
 *
 * The run is picked by the account, never by a request id from the browser.
 * Kept out of the route files because a route may export only its handlers.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { track } from '@/lib/analytics/track';
import { PRODUCT_EVENTS } from '@/lib/analytics/events';

/** True once the opt-in is recorded; false when there is no run or the write fails. */
export async function optInLatestFinderRun(service: SupabaseClient, userId: string): Promise<boolean> {
  // The caller's latest run. Ordered by created_at because run_number is only
  // advisory (see migration 247) and an anonymous run always carries 1.
  const { data: runRow, error: runError } = await service
    .from('finder_requests')
    .select('id')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (runError || !runRow) {
    console.error('[finder/notify-me] no run to opt in:', runError?.message ?? 'none found');
    return false;
  }

  const requestId = (runRow as { id: string }).id;

  // Not additionally scoped on user_id: the signal may legitimately still be
  // unclaimed if the adoption's demand_signals write has not run yet, and
  // request_id already came from a row we proved belongs to this account.
  const { data: updated, error } = await service
    .from('demand_signals')
    .update({ notify_optin: true })
    .eq('request_id', requestId)
    .select('id')
    .limit(1);

  if (error) {
    console.error('[finder/notify-me] update failed:', error.message);
    return false;
  }

  const demandId = (updated as Array<{ id: string }> | null)?.[0]?.id ?? null;
  if (demandId) {
    await track(PRODUCT_EVENTS.NOTIFY_ME_CLICKED, { demand_id: demandId }, { userId });
  }
  return true;
}
