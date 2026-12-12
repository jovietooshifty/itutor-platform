// /api/admin/marketing/dashboard — the growth dashboard (migrations 312, 313).
//
//   GET   ?range=24h|1w|1m|6m|ytd|max   (default 1m)
//         every number on /admin/marketing: true paid-join figures for the
//         range (confirmed / pending / refunded, active now, new and lost),
//         signups by role, retention, and the two range charts. Admins and
//         the marketing role.
//   PATCH {app_launch_date?, join_target?, target_days?}
//         the goal settings. Admins and the marketing role (Dec 7 review:
//         the goal is a marketing setting). Audited first.
//
// Paid joins count like subscriptions: a join is ACTIVE while the student
// still has a paid ACTIVE / GRACE / SECURED enrollment in that class, so the
// active line drops when someone stops paying. Signups only go up.
// Times are Trinidad (UTC-4, no DST). Counts only.

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/middleware/adminAuth';
import { getServiceClient } from '@/lib/supabase/server';
import { isMissingSchema } from '@/lib/supabase/schemaErrors';
import { logAdminActionStrict } from '@/lib/services/adminAudit';

export const dynamic = 'force-dynamic';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const TT_OFFSET = 4 * HOUR; // Trinidad midnight is 04:00 UTC

const RANGES = ['24h', '1w', '1m', '6m', 'ytd', 'max'] as const;
type Range = (typeof RANGES)[number];
type Bucket = 'hour' | 'day' | 'week' | 'month';

type Role = 'student' | 'parent' | 'tutor';
interface JoinEvent {
  paid_at: string;
  status: 'pending' | 'confirmed' | 'refunded';
  active: boolean;
  ended_at: string | null;
  first_period_end: string | null;
}
interface Events {
  signups: [Role, string][];
  joins: JoinEvent[];
}

function dayStart(value: string | null): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const t = Date.parse(`${value}T00:00:00-04:00`);
  return Number.isFinite(t) ? t : null;
}

function floorTo(t: number, bucket: Bucket): number {
  if (bucket === 'hour') return Math.floor(t / HOUR) * HOUR;
  const d = Math.floor((t - TT_OFFSET) / DAY);
  if (bucket === 'day') return d * DAY + TT_OFFSET;
  if (bucket === 'week') return (d - ((d + 3) % 7)) * DAY + TT_OFFSET; // Monday (1970-01-01 was a Thursday)
  const local = new Date(t - TT_OFFSET);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) + TT_OFFSET;
}

function nextBucket(t: number, bucket: Bucket): number {
  if (bucket === 'hour') return t + HOUR;
  if (bucket === 'day') return t + DAY;
  if (bucket === 'week') return t + 7 * DAY;
  const local = new Date(t - TT_OFFSET);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) + TT_OFFSET;
}

function bucketFor(spanMs: number): Bucket {
  if (spanMs <= 2 * DAY) return 'hour';
  if (spanMs <= 200 * DAY) return 'day';
  if (spanMs <= 3 * 365 * DAY) return 'week';
  return 'month';
}

function rangeStart(range: Range, now: number, earliest: number | null): number | null {
  switch (range) {
    case '24h': return now - DAY;
    case '1w': return now - 7 * DAY;
    case '1m': return now - 30 * DAY;
    case '6m': return now - 182 * DAY;
    case 'ytd': {
      const local = new Date(now - TT_OFFSET);
      return Date.UTC(local.getUTCFullYear(), 0, 1) + TT_OFFSET;
    }
    case 'max': return earliest;
  }
}

export async function GET(req: NextRequest) {
  const { error: authError } = await requireAdmin('marketing');
  if (authError) return authError;

  const rangeParam = req.nextUrl.searchParams.get('range') as Range | null;
  const range: Range = rangeParam && RANGES.includes(rangeParam) ? rangeParam : '1m';

  const service = getServiceClient();
  const eventsRes = await service.rpc('marketing_growth_events');
  if (eventsRes.error) {
    if (isMissingSchema(eventsRes.error)) return NextResponse.json({ unavailable: true });
    console.error('[marketing/dashboard] events failed:', eventsRes.error.message);
    return NextResponse.json({ error: 'Could not load the dashboard' }, { status: 500 });
  }
  const events = (eventsRes.data ?? { signups: [], joins: [] }) as Events;

  const now = Date.now();
  const signups = events.signups.map(([role, at]) => ({ role, t: Date.parse(at) }));
  const joins = events.joins.map((j) => ({
    ...j,
    t: Date.parse(j.paid_at),
    end: j.ended_at ? Date.parse(j.ended_at) : null,
    firstEnd: j.first_period_end ? Date.parse(j.first_period_end) : Date.parse(j.paid_at) + 30 * DAY,
  }));

  const earliest = Math.min(
    signups.length ? signups[0].t : now,
    joins.length ? joins[0].t : now
  );
  const since = rangeStart(range, now, earliest) ?? now - DAY;
  const bucket = bucketFor(now - since);

  // True figures for the range, from the same function the cumulative block uses.
  const summaryRes = await service.rpc('marketing_growth_summary', {
    p_since: range === 'max' ? null : new Date(since).toISOString(),
    p_until: new Date(now + 1000).toISOString(),
  });
  if (summaryRes.error) {
    if (isMissingSchema(summaryRes.error)) return NextResponse.json({ unavailable: true });
    console.error('[marketing/dashboard] summary failed:', summaryRes.error.message);
    return NextResponse.json({ error: 'Could not load the dashboard' }, { status: 500 });
  }

  // Refunded joins carry end = refunded_at, so this one rule covers them too.
  const activeAt = (at: number) => joins.filter((j) => j.t <= at && (j.end === null || j.end > at)).length;

  // Series: one point per bucket, the level at the end of that bucket.
  const signupSeries: { at: string; total: number; student: number; parent: number; tutor: number }[] = [];
  const joinSeries: { at: string; active: number; added: number; lost: number }[] = [];
  for (let s = floorTo(since, bucket); s <= now; s = nextBucket(s, bucket)) {
    const e = nextBucket(s, bucket);
    const levelAt = Math.min(e, now);
    let total = 0, student = 0, parent = 0, tutor = 0;
    for (const x of signups) {
      if (x.t < levelAt) total++;
      if (x.t >= s && x.t < e) {
        if (x.role === 'student') student++;
        else if (x.role === 'parent') parent++;
        else tutor++;
      }
    }
    let added = 0, lost = 0;
    for (const j of joins) {
      if (j.status !== 'refunded' && j.t >= s && j.t < e) added++;
      if (j.end !== null && j.end >= s && j.end < e && j.end > j.t) lost++;
    }
    signupSeries.push({ at: new Date(s).toISOString(), total, student, parent, tutor });
    joinSeries.push({ at: new Date(s).toISOString(), active: activeAt(levelAt), added, lost });
  }

  const inRange = (t: number) => t >= since && t <= now;
  const rangeJoins = joins.filter((j) => j.status !== 'refunded' && inRange(j.t)).length;
  const rangeLost = joins.filter((j) => j.end !== null && inRange(j.end) && j.end > j.t).length;

  // Retention: of the paid joins in this range whose first billing period has
  // ended, the share still paying now.
  const cohort = joins.filter((j) => (range === 'max' || inRange(j.t)) && j.firstEnd < now);
  const retained = cohort.filter((j) => j.active).length;

  return NextResponse.json(
    {
      range,
      since: new Date(since).toISOString(),
      until: new Date(now).toISOString(),
      bucket,
      summary: summaryRes.data,
      paid: {
        active_now: joins.filter((j) => j.active).length,
        active_at_start: activeAt(since),
        added: rangeJoins,
        lost: rangeLost,
      },
      retention: {
        eligible: cohort.length,
        retained,
        rate: cohort.length ? retained / cohort.length : null,
      },
      totals: { signups: signups.length },
      series: { signups: signupSeries, joins: joinSeries },
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function PATCH(req: NextRequest) {
  const { error: authError, profile } = await requireAdmin('marketing');
  if (authError || !profile) return authError;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 });

  const update: Record<string, unknown> = {};
  if (body.app_launch_date !== undefined) {
    if (body.app_launch_date === null || body.app_launch_date === '') {
      update.app_launch_date = null;
    } else if (typeof body.app_launch_date === 'string' && dayStart(body.app_launch_date) !== null) {
      update.app_launch_date = body.app_launch_date;
    } else {
      return NextResponse.json({ error: 'The start date must be a date' }, { status: 400 });
    }
  }
  for (const [field, max, label] of [
    ['join_target', 1_000_000, 'The goal'],
    ['target_days', 3650, 'The number of days'],
  ] as const) {
    if (body[field] === undefined) continue;
    const v = Number(body[field]);
    if (!Number.isInteger(v) || v < 1 || v > max) {
      return NextResponse.json({ error: `${label} must be a whole number from 1 to ${max.toLocaleString('en-TT')}` }, { status: 400 });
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
