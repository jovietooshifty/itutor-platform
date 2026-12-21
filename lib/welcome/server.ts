// Server only. "Is this user still to go through the Welcome back flow, and where
// is it?" for code that already knows who the user is and wants to route them.

import { isWelcomeBackEnabled } from '@/lib/featureFlags/welcomeBack';
import { loadPlanInput } from './load';
import { needsWelcomeFlow } from './plan';
import { welcomeFlowUrl } from './gate';

type Db = ReturnType<typeof import('@/lib/supabase/server').getServiceClient>;

/**
 * The flow's address for this user, or null when they are not pending, the flag is
 * off, or anything at all went wrong. `next` is where to go once the flow is done.
 */
export async function welcomeFlowPathIfPending(db: Db, userId: string, next?: string | null): Promise<string | null> {
  if (!isWelcomeBackEnabled()) return null;
  try {
    const input = await loadPlanInput(db, userId);
    if (!input || !needsWelcomeFlow(input)) return null;
    return welcomeFlowUrl(next);
  } catch (e) {
    console.error('[welcome-back] pending check failed:', e instanceof Error ? e.message : e);
    return null;
  }
}
