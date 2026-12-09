'use client';

/**
 * Side-by-side platform comparison for /admin/link-tracking: one card per
 * platform (Instagram, TikTok, Facebook, plus Other / offline when used).
 *
 * Built client-side from the same filtered rows as the links table, so the
 * date / type / owner / campaign filters apply here too. "Our accounts" counts
 * only our own social links (the old Link Tracking view); "Everything" adds
 * creator, UGC, school-lead and campaign links posted on that platform.
 *
 * Visitors are summed per link, so someone who opened two links of the same
 * platform counts twice. The page says so.
 */

import { useMemo, useState } from 'react';
import { Segmented } from '@/components/admin/demand/DemandUi';
import PlatformIcon from '@/components/admin/link-tracking/PlatformIcon';
import { GENERAL_LINK_KINDS, LINK_PLATFORMS, OTHER_PLATFORM, platformName, type LinkReportRow } from '@/lib/analytics/campaignLinks';

type Scope = 'own' | 'all';

interface PlatformTotal {
  platform: string;
  links: number;
  main: LinkReportRow | null;
  clicks: number;
  visitors: number;
  signups: number;
  paid: number;
  active: number;
}

const n = (v: number) => v.toLocaleString('en-TT');
const rate = (num: number, den: number) => {
  if (den <= 0) return '—';
  const p = (num / den) * 100;
  return `${p === 0 || p >= 10 ? Math.round(p) : p.toFixed(1)}%`;
};

function totalsFor(rows: LinkReportRow[], scope: Scope): PlatformTotal[] {
  const ids: string[] = [...LINK_PLATFORMS.map((p) => p.id as string)];
  // Creators, school leads and individuals are "General", not a platform, so they never appear here.
  const scoped = rows.filter((r) => !GENERAL_LINK_KINDS.includes(r.kind) && (scope === 'all' || r.kind === 'social'));
  if (scoped.some((r) => r.platform === OTHER_PLATFORM)) ids.push(OTHER_PLATFORM);
  return ids.map((platform) => {
    const mine = scoped.filter((r) => r.platform === platform);
    return {
      platform,
      links: mine.length,
      main: rows.find((r) => r.platform === platform && r.kind === 'social' && r.is_primary) ?? null,
      clicks: mine.reduce((a, r) => a + r.clicks, 0),
      visitors: mine.reduce((a, r) => a + r.visitors, 0),
      signups: mine.reduce((a, r) => a + r.signups, 0),
      paid: mine.reduce((a, r) => a + (r.paid_joins ?? 0), 0),
      active: mine.reduce((a, r) => a + (r.paid_joins_active ?? 0), 0),
    };
  });
}

/** One labelled bar: this platform's share of the column total. */
function ShareBar({ label, value, total }: { label: string; value: number; total: number }) {
  const share = total > 0 ? value / total : 0;
  return (
    <div>
      <div className="flex justify-between text-xs text-gray-600">
        <span>{label}</span>
        <span className="tabular-nums">{total > 0 ? `${Math.round(share * 100)}%` : '—'}</span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-gray-100">
        <div className="h-1.5 rounded-full bg-itutor-green" style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  );
}

export default function PlatformBreakdown({
  rows,
  paid,
  selected,
  onSelect,
  onCopy,
  copied,
}: {
  rows: LinkReportRow[];
  paid: boolean;
  selected: string | null;
  onSelect: (platform: string | null) => void;
  onCopy: (code: string) => void;
  copied: string | null;
}) {
  const [scope, setScope] = useState<Scope>('own');
  const platforms = useMemo(() => totalsFor(rows, scope), [rows, scope]);
  const sum = (k: 'clicks' | 'signups' | 'paid') => platforms.reduce((a, p) => a + p[k], 0);
  const all = { clicks: sum('clicks'), signups: sum('signups'), paid: sum('paid') };

  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-gray-900">By platform</h3>
          <p className="text-xs text-gray-500">
            {scope === 'own'
              ? 'Our own Instagram, TikTok and Facebook links, side by side.'
              : 'Every link posted on each platform: our accounts plus campaigns. Creators, school leads and individuals are general, not by platform.'}{' '}
            Click a platform to show only its links below.
          </p>
        </div>
        <Segmented<Scope>
          value={scope}
          options={[['own', 'Our accounts'], ['all', 'Everything on the platform']]}
          onChange={setScope}
        />
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {platforms.map((p) => {
          const isSelected = selected === p.platform;
          return (
            <section
              key={p.platform}
              className={`flex flex-col rounded-xl border bg-white p-4 shadow-sm ${
                isSelected ? 'border-itutor-green ring-2 ring-emerald-200' : 'border-gray-200'
              }`}
            >
              <div className="flex items-center gap-3">
                <PlatformIcon platform={p.platform} />
                <div className="min-w-0 flex-1">
                  <h4 className="text-base font-semibold text-gray-900">
                    {p.platform === OTHER_PLATFORM ? 'Other / offline' : platformName(p.platform)}
                  </h4>
                  <p className="text-xs text-gray-600">
                    {p.links} link{p.links === 1 ? '' : 's'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelect(isSelected ? null : p.platform)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                    isSelected
                      ? 'border-itutor-green bg-emerald-50 text-emerald-800'
                      : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  {isSelected ? 'Showing links' : 'Show links'}
                </button>
              </div>

              {p.main ? (
                <div className="mt-3 flex items-center gap-2 rounded-lg bg-gray-50 px-3 py-1.5">
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-gray-900">/r/{p.main.code}</span>
                  <button type="button" className="text-xs font-semibold text-itutor-green" onClick={() => onCopy(p.main!.code)}>
                    {copied === p.main.code ? 'Copied' : 'Copy'}
                  </button>
                </div>
              ) : null}

              <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-3">
                {(
                  [
                    ['Clicks', n(p.clicks)],
                    ['Visitors', n(p.visitors)],
                    ['Signups', n(p.signups)],
                    ['Paid joins', paid ? n(p.paid) : '—'],
                    ['Visit → signup', rate(p.signups, p.visitors)],
                    ['Signup → paid', paid ? rate(p.paid, p.signups) : '—'],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">{label}</dt>
                    <dd className="mt-0.5 text-xl font-bold tabular-nums text-gray-900">{value}</dd>
                  </div>
                ))}
              </dl>
              {paid && p.paid > 0 ? (
                <p className="mt-1 text-xs text-gray-600">{n(p.active)} of {n(p.paid)} still paying</p>
              ) : null}

              <div className="mt-3 space-y-2 border-t border-gray-100 pt-3">
                <ShareBar label="Share of clicks" value={p.clicks} total={all.clicks} />
                <ShareBar label="Share of signups" value={p.signups} total={all.signups} />
                {paid ? <ShareBar label="Share of paid joins" value={p.paid} total={all.paid} /> : null}
              </div>
            </section>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-gray-500">
        Shares compare the platforms shown here. Visitors are added up per link, so someone who opened
        two links on the same platform counts twice.
      </p>
    </div>
  );
}
