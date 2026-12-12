// =====================================================
// CAMPAIGN LINKS — shared shape for /admin/link-tracking
// =====================================================
// Client-safe: no server imports. Used by the admin page, its API route
// (/api/admin/campaign-links) and the Source column on /admin/signups.
//
// A link is a campaign_codes row (migration 267) served at /r/<code>.
// Clicks are `ref_click` product events; signups are profiles whose
// first_touch.ref is the code.

import type { Attribution } from './attribution';

export const LINK_PLATFORMS = [
  { id: 'instagram', name: 'Instagram' },
  { id: 'tiktok', name: 'TikTok' },
  { id: 'facebook', name: 'Facebook' },
] as const;

export type LinkPlatform = (typeof LINK_PLATFORMS)[number]['id'];

export function isLinkPlatform(value: unknown): value is LinkPlatform {
  return LINK_PLATFORMS.some((p) => p.id === value);
}

export function platformName(platform: string | null | undefined): string {
  return LINK_PLATFORMS.find((p) => p.id === platform)?.name ?? (platform || 'Other');
}

/**
 * The same shape migration 267 enforces. Lowercase only: /r/ lowercases before
 * looking a code up, so an uppercase row could never be reached.
 */
export const LINK_CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** Suggest a code for a new sub-link: "Story, tutor recruitment" → instagram-story-tutor-recruitment. */
export function suggestLinkCode(platform: string, label: string): string {
  const slug = label
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${platform}${slug ? `-${slug}` : ''}`.slice(0, 64).replace(/-+$/, '');
}

/** Where a link can send people. `null` is the /r/ default (/start). */
export const LINK_DESTINATIONS: Array<{ path: string | null; label: string }> = [
  { path: null, label: 'Find your iTutor (default)' },
  { path: '/', label: 'Home page' },
  { path: '/search', label: 'Browse tutors and classes' },
  { path: '/signup?role=tutor', label: 'Teacher sign-up' },
];

export function destinationLabel(path: string | null): string {
  return LINK_DESTINATIONS.find((d) => d.path === path)?.label ?? path ?? 'Find your iTutor (default)';
}

/**
 * Same rule /r/ applies before redirecting, so the admin cannot save a
 * destination the route would then refuse.
 */
export function isSafeLandingPath(raw: string): boolean {
  return (
    raw.startsWith('/') &&
    !raw.startsWith('//') &&
    !raw.startsWith('/\\') &&
    !raw.includes('://') &&
    raw.length <= 500
  );
}

export interface LinkStats {
  clicks: number;
  visitors: number;
  signups: number;
}

export interface CampaignLink extends LinkStats {
  code: string;
  platform: string;
  label: string | null;
  is_primary: boolean;
  landing_path: string | null;
  active: boolean;
  created_at: string;
}

export interface PlatformSummary extends LinkStats {
  platform: LinkPlatform;
  links: CampaignLink[];
}

export interface CampaignLinksPayload {
  days: number | null;
  platforms: PlatformSummary[];
  total: LinkStats;
  /** Links on platforms the page does not list (none today). */
  other: CampaignLink[];
}

export const EMPTY_STATS: LinkStats = { clicks: 0, visitors: 0, signups: 0 };

// ---------------------------------------------------------------------------
// Link types (migration 310, Marketing Admin Account Spec)
// ---------------------------------------------------------------------------

export const LINK_KINDS = [
  { id: 'social', name: 'Social', hint: 'Our own Instagram, TikTok or Facebook' },
  { id: 'campaign', name: 'Campaign', hint: 'An ad, flyer or other campaign' },
  { id: 'creator', name: 'Content creator', hint: 'One link per creator, showing everything they bring in' },
  // Retired for new links (creators get one General link; UGC uses social links). Kept so old rows still read.
  { id: 'ugc', name: 'UGC creator', hint: 'Retired' },
  { id: 'school_lead', name: 'School lead', hint: 'Joins count toward this lead’s payout' },
  { id: 'individual', name: 'Individual', hint: 'One person sharing their own link' },
] as const;

/** Kinds that belong to a named person or school, so the owner is required. */
export const OWNED_LINK_KINDS: readonly LinkKind[] = ['creator', 'ugc', 'school_lead', 'individual'];

/**
 * Kinds that are not tied to a platform: a school lead or individual shares
 * one link however they like, so the platform is always "General" (stored as
 * OTHER_PLATFORM) and they are left out of the by-platform comparison.
 */
export const GENERAL_LINK_KINDS: readonly LinkKind[] = ['school_lead', 'individual', 'creator'];

/** Kinds that can be tagged with a campaign. Only campaign links can. */
export const CAMPAIGN_LINK_KINDS: readonly LinkKind[] = ['campaign'];

export type LinkKind = (typeof LINK_KINDS)[number]['id'];

/** Types offered when creating or filtering. UGC is retired: use social links. */
export const SELECTABLE_LINK_KINDS = LINK_KINDS.filter((k) => k.id !== 'ugc');

export function isLinkKind(value: unknown): value is LinkKind {
  return LINK_KINDS.some((k) => k.id === value);
}

export function linkKindName(kind: string | null | undefined): string {
  return LINK_KINDS.find((k) => k.id === kind)?.name ?? 'Social';
}

/**
 * Platform for links that are not one of our social accounts: a school
 * lead's flyer, a creator's YouTube, a campaign poster. Matches the
 * campaign_codes.platform pattern.
 */
export const OTHER_PLATFORM = 'other';

/** One row of the flat links report (GET /api/admin/campaign-links?view=links). */
export interface LinkReportRow {
  code: string;
  platform: string;
  kind: LinkKind;
  label: string | null;
  owner_name: string | null;
  campaign: string | null;
  is_primary: boolean;
  landing_path: string | null;
  active: boolean;
  created_at: string;
  clicks: number;
  visitors: number;
  signups: number;
  signups_student: number;
  signups_parent: number;
  signups_tutor: number;
  /** Null until migration 313 (per-link joins) is applied. */
  paid_joins: number | null;
  paid_joins_confirmed: number | null;
  paid_joins_pending: number | null;
  /** Paid joins whose student is still paying for the class. */
  paid_joins_active: number | null;
  /** Approved class joins with no payment behind them (free classes). */
  free_joins: number | null;
}

export interface LinkReportPayload {
  from: string | null;
  to: string | null;
  rows: LinkReportRow[];
  /** False until migration 313: the page then hides the join columns. */
  paid_joins_available: boolean;
}

/** Paid joins per signup. Null when the link has no signups yet. */
export function paidConversion(row: Pick<LinkReportRow, 'signups' | 'paid_joins'>): number | null {
  return row.paid_joins !== null && row.signups > 0 ? row.paid_joins / row.signups : null;
}

/** Signups per unique visitor. Null when nobody has visited yet. */
export function conversionRate(stats: LinkStats): number | null {
  return stats.visitors > 0 ? stats.signups / stats.visitors : null;
}

/** "Instagram · Bio link", or "Instagram · Main link". */
export function linkName(link: Pick<CampaignLink, 'platform' | 'label' | 'is_primary'>): string {
  return `${platformName(link.platform)} · ${link.is_primary || !link.label ? 'Main link' : link.label}`;
}

/** utm_source values the platforms add on their own (Instagram tags bio taps `ig`). */
const UTM_SOURCE_NAMES: Record<string, string> = {
  ig: 'Instagram',
  instagram: 'Instagram',
  fb: 'Facebook',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  tt: 'TikTok',
};

/**
 * Describe a profile's first_touch / last_touch for the signups table.
 * A known tracking link wins; then utm_source; then the raw ref.
 */
export function describeTouch(
  touch: Attribution | null | undefined,
  links: Map<string, Pick<CampaignLink, 'platform' | 'label' | 'is_primary'>>
): { text: string; tracked: boolean } | null {
  if (!touch) return null;
  const ref = touch.ref?.toLowerCase();
  const link = ref ? links.get(ref) : undefined;
  if (link) return { text: linkName(link), tracked: true };

  const source = touch.utm_source?.toLowerCase();
  if (source && source !== 'ref') {
    const named = UTM_SOURCE_NAMES[source] ?? touch.utm_source!;
    return { text: touch.utm_medium ? `${named} (${touch.utm_medium})` : named, tracked: false };
  }
  if (touch.ref) return { text: `ref: ${touch.ref}`, tracked: false };
  return null;
}

// ---------------------------------------------------------------------------
// The four groups the admin screens use (Dec 2026 redesign)
// ---------------------------------------------------------------------------

/** What the admin sees: five stored types collapse into four plain groups. */
export type UiLinkKind = 'channel' | 'campaign' | 'person' | 'school';

export const UI_LINK_KINDS: Array<{ id: UiLinkKind; name: string; plural: string; help: string }> = [
  { id: 'channel', name: 'Our channel', plural: 'Our channels', help: 'Our own Instagram, TikTok or Facebook' },
  { id: 'campaign', name: 'Campaign', plural: 'Campaigns', help: 'An ad, flyer or other campaign' },
  { id: 'person', name: 'Person', plural: 'People', help: 'A content creator or an individual' },
  { id: 'school', name: 'School', plural: 'Schools', help: 'Joins count toward the lead’s payout' },
];

export function uiLinkKind(kind: LinkKind): UiLinkKind {
  switch (kind) {
    case 'social':
      return 'channel';
    case 'campaign':
      return 'campaign';
    case 'school_lead':
      return 'school';
    default:
      return 'person'; // creator, individual, and retired ugc
  }
}

export function uiKindName(kind: LinkKind): string {
  return UI_LINK_KINDS.find((k) => k.id === uiLinkKind(kind))?.name ?? 'Link';
}

/** The platform a row is grouped under. General kinds have none. */
export function platformGroupName(row: Pick<LinkReportRow, 'kind' | 'platform'>): string {
  if (GENERAL_LINK_KINDS.includes(row.kind)) return 'General';
  return row.platform === OTHER_PLATFORM ? 'Other / offline' : platformName(row.platform);
}
