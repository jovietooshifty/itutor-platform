// /api/admin/marketing/dashboard — the growth dashboard (migration 312).
//
//   GET   ?from=YYYY-MM-DD&to=YYYY-MM-DD   every number on /admin/marketing
//         (default: the last 30 days). Admins and the marketing role.
//   PATCH {app_launch_date?, join_target?, target_days?}
//         the target settings. Full admins only: day one of the 90 is a
//         business decision, not a marketing setting. Audited first.
//
// All counting happens in marketing_growth_summary(), so the page and a
// hand-written SQL check of it apply the same rules. Counts only.

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/middleware/adminAuth';
import { getServiceClient } from '@/lib/supabase/server';
import { isMissingSchema } from '@/lib/supabase/schemaErrors';
import { logAdminActionStrict } from '@/lib/services/adminAudit';

export const dynamic = 'force-dynamic';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A YYYY-MM-DD day in Trinidad (UTC-4, no DST) as the instant it starts. */
function dayStart(value: string | null): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const t = Date.parse(`${value}T00:00:00-04:00`);
  return Number.isFinite(t) ? t : null;
}

function todayInTrinidad(): string {
  return new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export async function GET(req: NextRequest) {
  const { error: authError } = await requireAdmin('marketing');
  if (authError) return authError;

  const sp = req.nextUrl.searchParams;
  const to = sp.get('to') && dayStart(sp.get('to')) !== null ? sp.get('to')! : todayInTrinidad();
  const toStart = dayStart(to)!;
  const fromParam = sp.get('from');
  const from =
    fromParam && dayStart(fromParam) !== null && dayStart(fromParam)! <= toStart
      ? fromParam
      : // 30 days ending on `to`. toStart is 04:00 UTC, so the UTC date is the Trinidad date.
        new Date(toStart - 29 * DAY_MS).toISOString().slice(0, 10);

  const since = new Date(dayStart(from)!).toISOString();
  const until = new Date(toStart + DAY_MS).toISOString(); // end of the `to` day, exclusive

  const { data, error } = await getServiceClient().rpc('marketing_growth_summary', {
    p_since: since,
    p_until: until,
  });
  if (error) {
    if (isMissingSchema(error)) return NextResponse.json({ unavailable: true });
    console.error('[marketing/dashboard] summary failed:', error.message);
    return NextResponse.json({ error: 'Could not load the dashboard' }, { status: 500 });
  }

  return NextResponse.json({ from, to, summary: data }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function PATCH(req: NextRequest) {
  const { error: authError, profile } = await requireAdmin('full');
  if (authError) return authError;
  if (profile?.role !== 'admin') {
    return NextResponse.json({ error: 'Only an admin can change the growth target' }, { status: 403 });
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 });

  const update: Record<string, unknown> = {};
  if (body.app_launch_date !== undefined) {
    if (body.app_launch_date === null || body.app_launch_date === '') {
      update.app_launch_date = null;
    } else if (typeof body.app_launch_date === 'string' && dayStart(body.app_launch_date) !== null) {
      update.app_launch_date = body.app_launch_date;
    } else {
      return NextResponse.json({ error: 'The launch date must be a date' }, { status: 400 });
    }
  }
  for (const [field, max] of [['join_target', 1_000_000], ['target_days', 3650]] as const) {
    if (body[field] === undefined) continue;
    const v = Number(body[field]);
    if (!Number.isInteger(v) || v < 1 || v > max) {
      return NextResponse.json({ error: `${field} must be a whole number` }, { status: 400 });
    }
    update[field] = v;
  }
  if (Object.keys(update).length === 0) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 });

  const service = getServiceClient();
  const { data: before } = await service.from('marketing_settings').select('*').eq('id', true).maybeSingle();

  try {
    await logAdminActionStrict(
      { id: profile.id, email: profile.email },
      { action: 'marketing.settings.update', targetType: 'marketing_settings', details: { before, update } }
    );
  } catch {
    return NextResponse.json({ error: 'Could not write the audit log, so nothing was changed.' }, { status: 503 });
  }

  const { error } = await service
    .from('marketing_settings')
    .update({ ...update, updated_at: new Date().toISOString(), updated_by: profile.id })
    .eq('id', true);
  if (error) {
    console.error('[marketing/dashboard] settings update failed:', error.message);
    return NextResponse.json({ error: 'Could not save the settings' }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
