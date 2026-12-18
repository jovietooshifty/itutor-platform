// /api/welcome-back — the Welcome back flow for existing users.
//
//   GET   -> { pending: false }                    flag off, not pending, or anything failed
//            { pending: true, plan }               the steps this user still has
//   POST  { step, answer }                         saves ONE step's answer (full_name, phone,
//                                                  year_level, country, school)
//   POST  { complete: true }                       marks the flow done for the caller
//
// Rename class and payout address are not saved here: the screens call the routes
// that already own them (PATCH /api/groups/[id], POST /api/tutor/payout-address).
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
import { buildWelcomePlan, needsWelcomeFlow, requiredStepsLeft, type PlanInput } from '@/lib/welcome/plan';
import {
  parseCountry,
  parseFullName,
  parsePhone,
  parseSchoolId,
  parseYearLevel,
  type Parsed,
} from '@/lib/welcome/answers';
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

type Db = ReturnType<typeof getServiceClient>;
type Saved = { status: number; body: Record<string, unknown> } | null;

const bad = (error: string, status = 400): Saved => ({ status, body: { error } });

/** Validate one answer and write it. null means saved; anything else is the error to send. */
async function saveStep(db: Db, userId: string, input: PlanInput, step: string, answer: unknown): Promise<Saved> {
  const role = input.role;
  const write = async (update: Record<string, unknown>): Promise<Saved> => {
    const { error } = await db.from('profiles').update(update).eq('id', userId);
    if (error) {
      console.error(`[welcome-back] saving ${step} failed:`, error.message);
      return bad('save_failed', 500);
    }
    return null;
  };
  const invalid = (p: Parsed<unknown> & { ok: false }) => bad(p.error);

  switch (step) {
    case 'full_name': {
      // The service client bypasses the name-lock trigger (migration 277), so the
      // lock is enforced here: a tutor whose legal name is set by the ID check
      // cannot be renamed through this route.
      if (role === 'tutor' && input.nameLocked) return bad('name_locked', 409);
      const p = parseFullName(answer);
      if (!p.ok) return invalid(p);
      // One name to both columns: the site shows display_name before full_name.
      return write({ full_name: p.value.full_name, display_name: p.value.full_name });
    }
    case 'phone': {
      if (role !== 'tutor' && role !== 'parent') return bad('not_for_this_role');
      const p = parsePhone(answer);
      if (!p.ok) return invalid(p);
      return write(p.value);
    }
    case 'year_level': {
      if (role !== 'student') return bad('not_for_this_role');
      const p = parseYearLevel(answer);
      if (!p.ok) return invalid(p);
      return write(p.value);
    }
    case 'country': {
      if (role !== 'student') return bad('not_for_this_role');
      const p = parseCountry(answer);
      if (!p.ok) return invalid(p);
      const { data: known } = await db.from('countries').select('code').eq('code', p.value.country).maybeSingle();
      if (!known) return bad('Choose your country.');
      return write(p.value);
    }
    case 'school': {
      if (role !== 'tutor' && role !== 'student') return bad('not_for_this_role');
      const p = parseSchoolId(answer);
      if (!p.ok) return invalid(p);
      // The name comes from the table, never from the request, so a school can only
      // be saved as one that exists. The id is what the marketplace filter keys on.
      const { data: school } = await db
        .from('institutions')
        .select('id, name')
        .eq('id', p.value.institutionId)
        .eq('is_active', true)
        .maybeSingle();
      if (!school) return bad('Pick your school from the list.');
      return write({ school: (school as { name: string }).name, institution_id: (school as { id: string }).id });
    }
    default:
      return bad('unsupported');
  }
}

export async function POST(request: NextRequest) {
  if (!isWelcomeBackEnabled()) {
    return NextResponse.json({ error: 'disabled' }, { status: 409, headers: NO_STORE });
  }

  const body = await request.json().catch(() => ({}));
  const step = typeof body?.step === 'string' ? body.step : null;
  if (!step && body?.complete !== true) {
    return NextResponse.json({ error: 'unsupported' }, { status: 400, headers: NO_STORE });
  }

  const userId = await sessionUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });

  const db = getServiceClient();
  const input = await loadPlanInput(db, userId);
  if (!input) return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: NO_STORE });

  // Already done, or not a role the flow is for: nothing to write.
  if (!needsWelcomeFlow(input)) {
    return step
      ? NextResponse.json({ error: 'not_pending' }, { status: 409, headers: NO_STORE })
      : NextResponse.json({ ok: true }, { headers: NO_STORE });
  }

  if (step) {
    const failed = await saveStep(db, userId, input, step, body.answer);
    return failed
      ? NextResponse.json(failed.body, { status: failed.status, headers: NO_STORE })
      : NextResponse.json({ ok: true }, { headers: NO_STORE });
  }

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
