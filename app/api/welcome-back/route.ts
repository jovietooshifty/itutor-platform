// /api/welcome-back — the Welcome back flow for existing users.
//
//   GET   -> { pending: false }                    flag off, not pending, or anything failed
//            { pending: true, plan }               the steps this user still has
//   POST  { complete: true }                       marks the flow done for the caller
//
// The flag (WELCOME_BACK_ENABLED) is read here, on the server, and never reaches a
// bundle: the browser gate only asks this route. Every failure on GET answers
// "not pending", so a broken read lets the user through instead of locking them in.
//
// Reads and the one write go through the service client but are scoped to the user
// id taken from the session, never from the request.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { isWelcomeBackEnabled } from '@/lib/featureFlags/welcomeBack';
import { loadPlanInput } from '@/lib/welcome/load';
import { buildWelcomePlan, needsWelcomeFlow, requiredStepsLeft } from '@/lib/welcome/plan';
import { WELCOME_BACK_VERSION } from '@/lib/welcome/version';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' };

async function sessionUserId(): Promise<string | null> {
  const supabase = await getServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user?.id ?? null;
}

export async function GET() {
  const notPending = NextResponse.json({ pending: false }, { headers: NO_STORE });
  if (!isWelcomeBackEnabled()) return notPending;

  try {
    const userId = await sessionUserId();
    if (!userId) return notPending;

    const input = await loadPlanInput(getServiceClient(), userId);
    if (!input || !needsWelcomeFlow(input)) return notPending;

    const plan = buildWelcomePlan(input);
    if (!plan) return notPending;
    return NextResponse.json({ pending: true, plan }, { headers: NO_STORE });
  } catch (e) {
    console.error('[welcome-back] GET failed:', e instanceof Error ? e.message : e);
    return notPending;
  }
}

export async function POST(request: NextRequest) {
  if (!isWelcomeBackEnabled()) {
    return NextResponse.json({ error: 'disabled' }, { status: 409, headers: NO_STORE });
  }

  const body = await request.json().catch(() => ({}));
  if (body?.complete !== true) {
    return NextResponse.json({ error: 'unsupported' }, { status: 400, headers: NO_STORE });
  }

  const userId = await sessionUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });

  const db = getServiceClient();
  const input = await loadPlanInput(db, userId);
  if (!input) return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: NO_STORE });

  // Already done, or not a role the flow is for: nothing to write.
  if (!needsWelcomeFlow(input)) return NextResponse.json({ ok: true }, { headers: NO_STORE });

  // The server decides, not the client: required steps must really be saved.
  const plan = buildWelcomePlan(input);
  const left = plan ? requiredStepsLeft(plan) : [];
  if (left.length > 0) {
    return NextResponse.json({ error: 'steps_left', steps: left.map((s) => s.id) }, { status: 409, headers: NO_STORE });
  }

  const { error } = await db
    .from('profiles')
    .update({ welcome_back_version: WELCOME_BACK_VERSION })
    .eq('id', userId);
  if (error) {
    console.error('[welcome-back] could not mark the flow done:', error.message);
    return NextResponse.json({ error: 'save_failed' }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
