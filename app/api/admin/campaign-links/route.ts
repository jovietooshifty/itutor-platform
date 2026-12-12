// /api/admin/campaign-links — the tracking links behind /admin/link-tracking.
//
//   GET   ?days=30        every link with its clicks / visitors / signups,
//                         grouped by platform
//   GET   ?view=links&from=&to=&kind=&owner=&campaign=[&format=csv]
//                         the flat report (migration 310): every link with
//                         signups by account type and, after migration 311,
//                         paid joins. Filters and CSV export.
//   POST  {platform, label?, code?, landing_path?, primary?,
//          kind?, owner_name?, campaign?}                      add a link
//   PATCH {code, label?, landing_path?, active?,
//          kind?, owner_name?, campaign?}                      edit or retire one
//
// A link's code is permanent once created: it is the URL people have already
// posted. There is no DELETE for the same reason — retiring keeps the URL
// working and keeps its history named. See migration 267.
//
// Open to admins and the marketing role. Every create and change is audited
// BEFORE it is made and refused if the audit row cannot be written: a link
// decides who is credited — and for school leads, paid — for a join.

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/middleware/adminAuth';
import { getServiceClient } from '@/lib/supabase/server';
import { logAdminActionStrict } from '@/lib/services/adminAudit';
// campaign_codes or campaign_link_stats absent = migration 267 not applied.
import { isMissingSchema } from '@/lib/supabase/schemaErrors';
import {
  CAMPAIGN_LINK_KINDS,
  EMPTY_STATS,
  GENERAL_LINK_KINDS,
  LINK_CODE_PATTERN,
  LINK_PLATFORMS,
  OTHER_PLATFORM,
  OWNED_LINK_KINDS,
  isLinkKind,
  isLinkPlatform,
  isSafeLandingPath,
  linkKindName,
  platformName,
  type CampaignLink,
  type CampaignLinksPayload,
  type LinkKind,
  type LinkReportPayload,
  type LinkReportRow,
  type LinkStats,
} from '@/lib/analytics/campaignLinks';

export const dynamic = 'force-dynamic';

const LINK_COLUMNS = 'code, platform, label, is_primary, landing_path, active, created_at';
/** Migration 310 columns. Selected separately so the page still loads one migration behind. */
const LINK_COLUMNS_310 = `${LINK_COLUMNS}, kind, owner_name, campaign`;

async function audit(
  profile: { id?: string | null; email?: string | null } | null,
  action: string,
  code: string,
  details: Record<string, unknown>
): Promise<NextResponse | null> {
  try {
    await logAdminActionStrict(
      { id: profile?.id ?? null, email: profile?.email ?? null },
      // target_id is a uuid column; a link is named by its code, so it goes in the label.
      { action, targetType: 'campaign_link', targetId: null, targetLabel: `/r/${code}`, details }
    );
    return null;
  } catch {
    return NextResponse.json(
      { error: 'Could not write the audit log, so nothing was changed. Try again.' },
      { status: 503 }
    );
  }
}

/** A YYYY-MM-DD (Trinidad, UTC-4) day boundary as an ISO instant; null when absent or invalid. */
function dayBoundary(value: string | null, endOfDay: boolean): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const t = Date.parse(`${value}T00:00:00-04:00`);
  if (!Number.isFinite(t)) return null;
  return new Date(endOfDay ? t + 24 * 60 * 60 * 1000 : t).toISOString();
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function linkReport(req: NextRequest): Promise<NextResponse> {
  const sp = req.nextUrl.searchParams;
  const fromDay = sp.get('from');
  const toDay = sp.get('to');
  const since = dayBoundary(fromDay, false);
  const until = dayBoundary(toDay, true);
  const kind = sp.get('kind');
  const owner = (sp.get('owner') ?? '').trim().toLowerCase();
  const campaign = (sp.get('campaign') ?? '').trim().toLowerCase();

  const service = getServiceClient();
  const [linksRes, reportRes, paidRes] = await Promise.all([
    service.from('campaign_codes').select(LINK_COLUMNS_310).order('created_at', { ascending: false }),
    service.rpc('campaign_link_report', { p_since: since, p_until: until }),
    // Migration 313: paid (with still-active) and free joins per link.
    // Absent before it: the join columns are hidden.
    service.rpc('campaign_link_join_stats', { p_since: since, p_until: until }),
  ]);

  if (linksRes.error || reportRes.error) {
    const error = linksRes.error ?? reportRes.error;
    if (isMissingSchema(error)) return NextResponse.json({ unavailable: true, reason: 'migration_310' });
    console.error('[admin/campaign-links] report failed:', error?.message);
    return NextResponse.json({ error: 'Could not load the links report' }, { status: 500 });
  }

  const paidAvailable = !paidRes.error;
  if (paidRes.error && !isMissingSchema(paidRes.error)) {
    console.error('[admin/campaign-links] paid joins failed:', paidRes.error.message);
  }

  type ReportRow = Record<string, number | string>;
  const reportBy = new Map(((reportRes.data ?? []) as ReportRow[]).map((r) => [String(r.code), r]));
  const paidBy = new Map(
    ((paidAvailable ? paidRes.data : []) as ReportRow[] | null ?? []).map((r) => [String(r.code).toLowerCase(), r])
  );

  const rows: LinkReportRow[] = ((linksRes.data ?? []) as unknown as Array<Record<string, unknown>>)
    .map((link) => {
      const code = String(link.code);
      const r = reportBy.get(code) ?? {};
      const p = paidBy.get(code.toLowerCase());
      return {
        code,
        platform: String(link.platform),
        kind: (isLinkKind(link.kind) ? link.kind : 'social') as LinkKind,
        label: (link.label as string | null) ?? null,
        owner_name: (link.owner_name as string | null) ?? null,
        campaign: (link.campaign as string | null) ?? null,
        is_primary: link.is_primary === true,
        landing_path: (link.landing_path as string | null) ?? null,
        active: link.active !== false,
        created_at: String(link.created_at),
        clicks: Number(r.clicks ?? 0),
        visitors: Number(r.visitors ?? 0),
        signups: Number(r.signups ?? 0),
        signups_student: Number(r.signups_student ?? 0),
        signups_parent: Number(r.signups_parent ?? 0),
        signups_tutor: Number(r.signups_tutor ?? 0),
        paid_joins: paidAvailable ? Number(p?.paid_joins ?? 0) : null,
        paid_joins_confirmed: paidAvailable ? Number(p?.confirmed ?? 0) : null,
        paid_joins_pending: paidAvailable ? Number(p?.pending ?? 0) : null,
        paid_joins_active: paidAvailable ? Number(p?.active_paid ?? 0) : null,
        free_joins: paidAvailable ? Number(p?.free_joins ?? 0) : null,
      };
    })
    .filter((row) => {
      if (kind && isLinkKind(kind) && row.kind !== kind) return false;
      if (owner && !(row.owner_name ?? '').toLowerCase().includes(owner)) return false;
      if (campaign && !(row.campaign ?? '').toLowerCase().includes(campaign)) return false;
      return true;
    });

  if (sp.get('format') === 'csv') {
    const header = [
      'link', 'type', 'platform', 'name', 'owner', 'campaign', 'active',
      'clicks', 'visitors', 'signups', 'student_signups', 'parent_signups', 'tutor_signups',
      ...(paidAvailable
        ? ['paid_joins', 'confirmed_paid_joins', 'pending_paid_joins', 'still_paying', 'free_class_joins', 'signup_to_paid']
        : []),
    ];
    const lines = rows.map((r) =>
      [
        `/r/${r.code}`, linkKindName(r.kind), platformName(r.platform), r.label ?? (r.is_primary ? 'Main link' : ''),
        r.owner_name, r.campaign, r.active ? 'yes' : 'no',
        r.clicks, r.visitors, r.signups, r.signups_student, r.signups_parent, r.signups_tutor,
        ...(paidAvailable
          ? [
              r.paid_joins, r.paid_joins_confirmed, r.paid_joins_pending, r.paid_joins_active, r.free_joins,
              r.signups > 0 && r.paid_joins !== null ? (r.paid_joins / r.signups).toFixed(3) : '',
            ]
          : []),
      ].map(csvCell).join(',')
    );
    const range = `${fromDay || 'start'}_to_${toDay || 'today'}`;
    return new NextResponse([header.join(','), ...lines].join('\n') + '\n', {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="itutor-links_${range}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  const payload: LinkReportPayload = {
    from: fromDay,
    to: toDay,
    rows,
    paid_joins_available: paidAvailable,
  };
  return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } });
}

interface StatsRow {
  level: 'link' | 'platform' | 'total';
  platform: string | null;
  code: string | null;
  clicks: number | string;
  visitors: number | string;
  signups: number | string;
}

function toStats(row: StatsRow | undefined): LinkStats {
  if (!row) return { ...EMPTY_STATS };
  // bigint arrives as a number or a string depending on size; normalise both.
  return {
    clicks: Number(row.clicks) || 0,
    visitors: Number(row.visitors) || 0,
    signups: Number(row.signups) || 0,
  };
}

/** Null for "no change"/absent, '' for "clear", otherwise the trimmed value. */
function readText(value: unknown, max: number): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  return value.trim().slice(0, max);
}

function readLandingPath(value: unknown): { ok: true; path: string | null | undefined } | { ok: false } {
  if (value === undefined) return { ok: true, path: undefined };
  if (value === null || value === '') return { ok: true, path: null };
  if (typeof value !== 'string') return { ok: false };
  const path = value.trim();
  if (!path) return { ok: true, path: null };
  return isSafeLandingPath(path) ? { ok: true, path } : { ok: false };
}

export async function GET(req: NextRequest) {
  const { error: authError } = await requireAdmin('marketing');
  if (authError) return authError;

  if (req.nextUrl.searchParams.get('view') === 'links') return linkReport(req);

  const service = getServiceClient();

  const daysParam = Number(req.nextUrl.searchParams.get('days'));
  const days = Number.isInteger(daysParam) && daysParam > 0 ? daysParam : null;
  const since = days ? new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString() : null;

  const [linksRes, statsRes] = await Promise.all([
    service
      .from('campaign_codes')
      .select(LINK_COLUMNS)
      .order('is_primary', { ascending: false })
      .order('created_at', { ascending: true }),
    service.rpc('campaign_link_stats', { p_since: since }),
  ]);

  if (linksRes.error || statsRes.error) {
    const error = linksRes.error ?? statsRes.error;
    if (isMissingSchema(error)) {
      return NextResponse.json({ unavailable: true });
    }
    console.error('[admin/campaign-links] load failed:', error?.message);
    return NextResponse.json({ error: 'Could not load tracking links' }, { status: 500 });
  }

  const rows = (statsRes.data ?? []) as StatsRow[];
  const byCode = new Map(rows.filter((r) => r.level === 'link').map((r) => [r.code, r]));
  const byPlatform = new Map(rows.filter((r) => r.level === 'platform').map((r) => [r.platform, r]));
  const total = rows.find((r) => r.level === 'total');

  const links: CampaignLink[] = (linksRes.data ?? []).map((link) => ({
    ...(link as Omit<CampaignLink, keyof LinkStats>),
    ...toStats(byCode.get(link.code as string)),
  }));

  const payload: CampaignLinksPayload = {
    days,
    platforms: LINK_PLATFORMS.map(({ id }) => ({
      platform: id,
      ...toStats(byPlatform.get(id)),
      links: links.filter((l) => l.platform === id),
    })),
    total: toStats(total),
    other: links.filter((l) => !isLinkPlatform(l.platform)),
  };

  return NextResponse.json(payload);
}

export async function POST(req: NextRequest) {
  const { error: authError, profile } = await requireAdmin('marketing');
  if (authError) return authError;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const kind: LinkKind = body?.kind === undefined ? 'social' : isLinkKind(body.kind) ? body.kind : ('' as LinkKind);
  if (!kind) return NextResponse.json({ error: 'Choose a link type.' }, { status: 400 });
  if (kind === 'ugc') {
    return NextResponse.json({ error: 'UGC creator links are retired. Use a social link instead.' }, { status: 400 });
  }
  // School leads and individuals are "General": never tied to a platform.
  const platform = GENERAL_LINK_KINDS.includes(kind)
    ? OTHER_PLATFORM
    : body?.platform ?? (kind === 'social' ? undefined : OTHER_PLATFORM);
  // Our own social accounts are one of the three; anything else may also be
  // "other" (a flyer, a creator's YouTube, a school's newsletter).
  if (!(isLinkPlatform(platform) || (kind !== 'social' && platform === OTHER_PLATFORM))) {
    return NextResponse.json(
      { error: kind === 'social' ? 'Choose Instagram, TikTok or Facebook.' : 'Choose a platform or Other.' },
      { status: 400 }
    );
  }
  const ownerName = readText(body?.owner_name, 120) || null;
  const campaignName = CAMPAIGN_LINK_KINDS.includes(kind) ? readText(body?.campaign, 120) || null : null;
  if (OWNED_LINK_KINDS.includes(kind) && !ownerName) {
    return NextResponse.json({ error: 'Name who this link belongs to.' }, { status: 400 });
  }

  // A content creator gets exactly one link, so it shows everything they bring in.
  if (kind === 'creator' && ownerName) {
    const escaped = ownerName.replace(/[\\%_]/g, (c) => '\\' + c);
    const { data: mine } = await getServiceClient()
      .from('campaign_codes')
      .select('code')
      .eq('kind', 'creator')
      .ilike('owner_name', escaped)
      .limit(1);
    if (mine && mine.length > 0) {
      return NextResponse.json(
        { error: `${ownerName} already has a link: /r/${mine[0].code}. Each creator gets one.` },
        { status: 409 }
      );
    }
  }

  // A platform's main link is one of our own accounts' bio links.
  const primary = body?.primary === true && kind === 'social';
  const label = readText(body?.label, 120) || null;
  if (!primary && !label) {
    return NextResponse.json({ error: 'Give the link a name, like "Bio link".' }, { status: 400 });
  }

  const code = (typeof body?.code === 'string' && body.code.trim() ? body.code : primary ? platform : '')
    .trim()
    .toLowerCase();
  if (!LINK_CODE_PATTERN.test(code)) {
    return NextResponse.json(
      { error: 'The link ending can use lowercase letters, numbers, - and _ (up to 64).' },
      { status: 400 }
    );
  }

  const landing = readLandingPath(body?.landing_path);
  if (!landing.ok) {
    return NextResponse.json({ error: 'The destination must be a path on this site, like /search.' }, { status: 400 });
  }

  const service = getServiceClient();

  const { data: taken } = await service.from('campaign_codes').select('code').eq('code', code).maybeSingle();
  if (taken) {
    return NextResponse.json({ error: `/r/${code} is already taken. Choose a different ending.` }, { status: 409 });
  }

  const denied = await audit(profile, 'link.create', code, {
    kind, platform, label: primary ? null : label, owner_name: ownerName, campaign: campaignName,
    landing_path: landing.path ?? null, primary,
  });
  if (denied) return denied;

  const { data, error } = await service
    .from('campaign_codes')
    .insert({
      code,
      platform,
      label: primary ? null : label,
      is_primary: primary,
      kind,
      // Migration 310 columns: sent only when set, so a social link can still
      // be created one migration behind.
      ...(ownerName ? { owner_name: ownerName } : {}),
      ...(campaignName ? { campaign: campaignName } : {}),
      landing_path: landing.path ?? null,
      created_by: profile?.id ?? null,
    })
    .select(LINK_COLUMNS)
    .single();

  if (error) {
    if (String(error.code) === '23505') {
      const message = primary
        ? `${platform} already has a main link.`
        : `/r/${code} is already taken. Choose a different ending.`;
      return NextResponse.json({ error: message }, { status: 409 });
    }
    console.error('[admin/campaign-links] create failed:', error.message);
    return NextResponse.json({ error: 'Could not create the link' }, { status: 500 });
  }

  return NextResponse.json({ link: { ...data, ...EMPTY_STATS } }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const { error: authError, profile } = await requireAdmin('marketing');
  if (authError) return authError;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const code = typeof body?.code === 'string' ? body.code.trim().toLowerCase() : '';
  if (!LINK_CODE_PATTERN.test(code)) {
    return NextResponse.json({ error: 'Unknown link' }, { status: 400 });
  }

  const service = getServiceClient();
  const { data: existing, error: readError } = await service
    .from('campaign_codes')
    .select('*')
    .eq('code', code)
    .maybeSingle();
  if (readError) {
    console.error('[admin/campaign-links] read failed:', readError.message);
    return NextResponse.json({ error: 'Could not update the link' }, { status: 500 });
  }
  if (!existing) return NextResponse.json({ error: 'Unknown link' }, { status: 404 });

  const update: Record<string, unknown> = {};

  const label = readText(body?.label, 120);
  if (label !== undefined) {
    if (existing.is_primary) {
      return NextResponse.json({ error: 'The main link is named after its platform.' }, { status: 400 });
    }
    if (!label) return NextResponse.json({ error: 'A sub-link needs a name.' }, { status: 400 });
    update.label = label;
  }

  const landing = readLandingPath(body?.landing_path);
  if (!landing.ok) {
    return NextResponse.json({ error: 'The destination must be a path on this site, like /search.' }, { status: 400 });
  }
  if (landing.path !== undefined) update.landing_path = landing.path;

  if (typeof body?.active === 'boolean') update.active = body.active;

  if (body?.kind !== undefined) {
    if (!isLinkKind(body.kind)) return NextResponse.json({ error: 'Choose a link type.' }, { status: 400 });
    if (existing.is_primary && body.kind !== 'social') {
      return NextResponse.json({ error: 'A platform’s main link stays a social link.' }, { status: 400 });
    }
    update.kind = body.kind;
  }
  const ownerName = readText(body?.owner_name, 120);
  if (ownerName !== undefined) update.owner_name = ownerName || null;
  const campaignName = readText(body?.campaign, 120);
  if (campaignName !== undefined) update.campaign = campaignName || null;

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: 'Nothing to change' }, { status: 400 });
  }
  update.updated_at = new Date().toISOString();

  const changed: Record<string, { from: unknown; to: unknown }> = {};
  for (const [field, to] of Object.entries(update)) {
    if (field === 'updated_at') continue;
    changed[field] = { from: (existing as Record<string, unknown>)[field] ?? null, to };
  }
  const action = update.active === false ? 'link.deactivate' : update.active === true ? 'link.reactivate' : 'link.update';
  const denied = await audit(profile, action, code, { changed });
  if (denied) return denied;

  const { data, error } = await service
    .from('campaign_codes')
    .update(update)
    .eq('code', code)
    .select(LINK_COLUMNS)
    .single();

  if (error) {
    console.error('[admin/campaign-links] update failed:', error.message);
    return NextResponse.json({ error: 'Could not update the link' }, { status: 500 });
  }

  return NextResponse.json({ link: data });
}
