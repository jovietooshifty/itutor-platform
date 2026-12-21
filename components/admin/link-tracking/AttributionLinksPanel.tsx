'use client';

/**
 * Attribution Links list (Dec 2026 redesign).
 *
 * One screen: filter chips by link group, search, a period; four totals; and a
 * table that can be grouped by Link, Owner or Platform. Rows expand for the
 * detail and the deactivate action. New links are made on their own page
 * (/admin/link-tracking/new).
 *
 * Group rules: school leads, creators and individuals are "General" and never
 * sit under a platform. Paid joins and conversion come from migration 313.
 */

import DateInput from '@/components/ui/DateInput';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pill, Segmented } from '@/components/admin/demand/DemandUi';
import { ShowMoreFooter, useShowMore } from '@/components/admin/ShowMore';
import PlatformIcon from '@/components/admin/link-tracking/PlatformIcon';
import {
  UI_LINK_KINDS,
  destinationLabel,
  linkKindName,
  platformGroupName,
  platformName,
  uiLinkKind,
  OTHER_PLATFORM,
  type LinkReportPayload,
  type LinkReportRow,
  type UiLinkKind,
} from '@/lib/analytics/campaignLinks';

type Group = 'links' | 'owners' | 'platforms';
type Period = '7' | '30' | '90' | 'all' | 'custom';

const n = (v: number | null) => (v === null ? '—' : v.toLocaleString('en-TT'));
const pct = (num: number, den: number) => (den > 0 ? `${Math.round((num / den) * 100)}%` : '—');
const plural = (count: number, word: string) => `${count.toLocaleString('en-TT')} ${word}${count === 1 ? '' : 's'}`;
const sum = (rows: LinkReportRow[], f: (r: LinkReportRow) => number | null) => rows.reduce((a, r) => a + (f(r) ?? 0), 0);

const KIND_TONE: Record<UiLinkKind, 'gray' | 'amber' | 'green' | 'blue'> = {
  channel: 'gray',
  campaign: 'amber',
  person: 'green',
  school: 'blue',
};

const GRID =
  'grid grid-cols-[minmax(260px,2.6fr)_repeat(4,minmax(84px,1fr))_minmax(100px,1fr)_100px] items-center gap-2';

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function linksUrl(from: string, to: string, extra: Record<string, string> = {}) {
  const p = new URLSearchParams({ view: 'links', ...extra });
  if (from) p.set('from', from);
  if (to) p.set('to', to);
  return `/api/admin/campaign-links?${p.toString()}`;
}

interface Item {
  id: string;
  name: string;
  slug: string;
  kind: UiLinkKind | null;
  meta: string;
  platform: string | null;
  src: LinkReportRow[];
  single: LinkReportRow | null;
}

function buildItems(rows: LinkReportRow[], group: Group): Item[] {
  if (group === 'links') {
    return rows.map((r) => ({
      id: r.code,
      name: r.kind === 'social' ? `${platformName(r.platform)} · ${r.is_primary ? 'Main link' : r.label ?? ''}` : r.label ?? r.code,
      slug: `/r/${r.code}`,
      kind: uiLinkKind(r.kind),
      meta: [r.owner_name, r.campaign, r.active ? '' : 'Inactive'].filter(Boolean).join(' · '),
      platform: r.kind === 'social' ? r.platform : null,
      src: [r],
      single: r,
    }));
  }
  const by = new Map<string, LinkReportRow[]>();
  for (const r of rows) {
    const key = group === 'owners' ? r.owner_name?.trim() ?? '' : platformGroupName(r);
    if (!key) continue;
    by.set(key, [...(by.get(key) ?? []), r]);
  }
  return [...by.entries()].map(([key, src]) => ({
    id: `${group}:${key}`,
    name: key,
    slug: '',
    kind: group === 'owners' ? uiLinkKind(src[0].kind) : null,
    meta: plural(src.length, 'link'),
    platform: group === 'platforms' && key !== 'General' ? (src.find((r) => r.platform !== OTHER_PLATFORM)?.platform ?? null) : null,
    src,
    single: null,
  }));
}

function HelpPanel() {
  return (
    <div
      role="region"
      aria-label="How counts work"
      className="absolute right-5 top-[68px] z-10 flex w-[420px] max-w-[calc(100%-40px)] flex-col gap-2 rounded-xl border border-gray-200 bg-white p-4 text-xs leading-relaxed text-gray-900 shadow-lg"
    >
      <div><b>Clicks</b> count every time a link is opened, repeats included. Link previews from Instagram, Facebook and WhatsApp are left out. <b>Visitors</b> are distinct browsers.</div>
      <div><b>Signups</b> are accounts whose first tracked link was this one, within 90 days of the tap, or who typed its code. Each account counts once.</div>
      <div><b>Paid joins</b> are a student&apos;s first payment for a class, credited to the link followed at checkout (within 90 days), otherwise to the signup link. Refunds are left out. <b>Free joins</b> are classes joined without paying, credited to the signup link.</div>
      <div className="text-gray-500">Someone who taps a link on their phone and signs up on another device can&apos;t be matched to it.</div>
    </div>
  );
}

export default function AttributionLinksPanel({ origin }: { origin: string }) {
  const [period, setPeriod] = useState<Period>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [kind, setKind] = useState<'all' | UiLinkKind>('all');
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<Group>('links');
  const [openId, setOpenId] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [data, setData] = useState<LinkReportPayload | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed' | 'unavailable'>('loading');
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const range = useMemo(() => {
    if (period === 'custom') return { from: customFrom, to: customTo };
    if (period === 'all') return { from: '', to: '' };
    return { from: isoDaysAgo(Number(period)), to: '' };
  }, [period, customFrom, customTo]);

  const load = useCallback(async (from: string, to: string) => {
    setState('loading');
    try {
      const res = await fetch(linksUrl(from, to), { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error();
      if (json.unavailable) { setState('unavailable'); return; }
      setData(json as LinkReportPayload);
      setState('ready');
    } catch {
      setState('failed');
    }
  }, []);

  useEffect(() => { void load(range.from, range.to); }, [range, load]);

  const paidOn = data?.paid_joins_available === true;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.rows ?? []).filter(
      (r) =>
        (kind === 'all' || uiLinkKind(r.kind) === kind) &&
        (!q || `${r.label ?? ''} ${r.code} ${r.owner_name ?? ''} ${r.campaign ?? ''} ${platformGroupName(r)}`.toLowerCase().includes(q))
    );
  }, [data, kind, query]);

  const items = useMemo(
    () => buildItems(filtered, group).sort((a, b) => sum(b.src, (r) => r.clicks) - sum(a.src, (r) => r.clicks)),
    [filtered, group]
  );
  const shown = useShowMore(items);

  const tot = useMemo(
    () => ({
      clicks: sum(filtered, (r) => r.clicks),
      visitors: sum(filtered, (r) => r.visitors),
      signups: sum(filtered, (r) => r.signups),
      paid: sum(filtered, (r) => r.paid_joins),
      confirmed: sum(filtered, (r) => r.paid_joins_confirmed),
      paying: sum(filtered, (r) => r.paid_joins_active),
      free: sum(filtered, (r) => r.free_joins),
    }),
    [filtered]
  );
  const maxClicks = Math.max(1, ...items.map((i) => sum(i.src, (r) => r.clicks)));

  const copy = async (code: string) => {
    const url = `${origin}/r/${code}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(code);
      setTimeout(() => setCopied((c) => (c === code ? null : c)), 1500);
    } catch {
      window.prompt('Copy this link', url);
    }
  };

  const setActive = async (row: LinkReportRow, active: boolean) => {
    if (!active && !window.confirm(`Deactivate /r/${row.code}?\n\nThe link keeps redirecting and keeps its history, but it credits no new signups or joins.`)) return;
    setBusyCode(row.code);
    const res = await fetch('/api/admin/campaign-links', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: row.code, active }),
    });
    setBusyCode(null);
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      window.alert(json?.error ?? 'Could not update the link');
      return;
    }
    void load(range.from, range.to);
  };

  const hasFilters = kind !== 'all' || query.trim() !== '';
  const chip = (on: boolean) =>
    `min-h-[40px] rounded-full border px-4 text-sm font-medium ${on ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-900 hover:bg-gray-50'}`;
  const periodBtn = (on: boolean) =>
    `rounded-lg px-3 py-1.5 text-sm ${on ? 'bg-white font-semibold text-gray-900 shadow-sm' : 'font-medium text-gray-600 hover:text-gray-900'}`;

  const stat = (label: string, value: string, hint: string) => (
    <div className="rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900">{value}</p>
      <p className="mt-0.5 text-xs text-gray-600">{hint}</p>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Link type" className="flex flex-wrap items-center gap-2">
          <button type="button" aria-pressed={kind === 'all'} onClick={() => setKind('all')} className={chip(kind === 'all')}>All</button>
          {UI_LINK_KINDS.map((k) => (
            <button key={k.id} type="button" aria-pressed={kind === k.id} onClick={() => setKind(k.id)} className={chip(kind === k.id)}>
              {k.plural}
            </button>
          ))}
          {hasFilters ? (
            <button type="button" onClick={() => { setKind('all'); setQuery(''); }} className="px-2 text-sm font-semibold text-emerald-800 underline">
              Clear
            </button>
          ) : null}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search links, owners, campaigns"
            aria-label="Search links"
            className="w-[300px] max-w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900"
          />
          <div role="group" aria-label="Period" className="flex gap-0.5 rounded-xl bg-gray-100 p-1">
            {([['7', '7D'], ['30', '30D'], ['90', '90D'], ['all', 'All time'], ['custom', 'Custom']] as Array<[Period, string]>).map(([v, label]) => (
              <button key={v} type="button" aria-pressed={period === v} onClick={() => setPeriod(v)} className={periodBtn(period === v)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {period === 'custom' ? (
        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-xs font-semibold text-gray-700">
            From
            <DateInput type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="mt-1 block rounded-lg border border-gray-300 px-2 py-1.5 text-sm text-gray-900" />
          </label>
          <label className="block text-xs font-semibold text-gray-700">
            To
            <DateInput type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="mt-1 block rounded-lg border border-gray-300 px-2 py-1.5 text-sm text-gray-900" />
          </label>
        </div>
      ) : null}

      {state === 'unavailable' ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Link types are not set up on this environment yet (migration 310).
        </p>
      ) : state === 'failed' ? (
        <p className="text-sm text-red-600">
          Could not load the links. <button type="button" className="underline" onClick={() => void load(range.from, range.to)}>Try again</button>
        </p>
      ) : !data ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : (
        <>
          <section aria-label="Totals" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {stat('Clicks', n(tot.clicks), plural(tot.visitors, 'visitor'))}
            {stat('Signups', n(tot.signups), `${pct(tot.signups, tot.visitors)} of visitors`)}
            {stat('Paid joins', paidOn ? n(tot.paid) : '—', paidOn ? `${pct(tot.paid, tot.signups)} of signups · ${tot.confirmed} confirmed · ${tot.paying} still paying` : 'Not set up yet')}
            {stat('Free joins', paidOn ? n(tot.free) : '—', 'Joined a class without paying')}
          </section>

          <section className="relative rounded-xl border border-gray-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div className="flex flex-wrap items-center gap-3">
                <Segmented<Group>
                  value={group}
                  options={[['links', 'Links'], ['owners', 'Owners'], ['platforms', 'Platforms']]}
                  onChange={(g) => { setGroup(g); setOpenId(null); }}
                />
                <span className="text-sm text-gray-600">
                  {plural(items.length, group === 'links' ? 'link' : group === 'owners' ? 'owner' : 'platform')}
                  {state === 'loading' ? ' · updating…' : ''}
                </span>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setHelp((v) => !v)} aria-expanded={help} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-semibold text-gray-800 hover:bg-gray-50">
                  How counts work
                </button>
                <a href={linksUrl(range.from, range.to, { format: 'csv' })} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-semibold text-gray-800 hover:bg-gray-50">
                  Export CSV
                </a>
              </div>
            </div>
            {help ? <HelpPanel /> : null}
            {group === 'platforms' ? (
              <p className="px-5 pb-3 text-xs text-gray-500">
                Creators, school leads and individuals are General: they are not tied to a platform. Visitors are added up per link, so a person who opened two links on one platform counts twice.
              </p>
            ) : null}

            <div className="overflow-x-auto rounded-b-xl">
              <div role="table" aria-label="Attribution results" className="min-w-[820px]">
                <div role="row" className={`${GRID} border-t border-gray-200 bg-gray-50 px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-gray-500`}>
                  <div role="columnheader">{group === 'links' ? 'Link' : group === 'owners' ? 'Owner' : 'Platform'}</div>
                  <div role="columnheader">Clicks</div>
                  <div role="columnheader">Signups</div>
                  <div role="columnheader">Paid joins</div>
                  <div role="columnheader">Free joins</div>
                  <div role="columnheader">Signup → paid</div>
                  <div role="columnheader" />
                </div>

                {shown.visible.map((it) => {
                  const open = openId === it.id;
                  const clicks = sum(it.src, (r) => r.clicks);
                  const visitors = sum(it.src, (r) => r.visitors);
                  const signups = sum(it.src, (r) => r.signups);
                  const paid = sum(it.src, (r) => r.paid_joins);
                  const row = it.single;
                  return (
                    <div key={it.id} role="rowgroup" className="border-t border-gray-200">
                      <div role="row" className={`${GRID} px-5 py-2`}>
                        <div role="cell">
                          <button type="button" aria-expanded={open} onClick={() => setOpenId(open ? null : it.id)} className="flex min-h-[52px] w-full items-center gap-3 text-left text-gray-900">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 transition-transform" style={{ transform: `rotate(${open ? 90 : 0}deg)` }}>
                              <path d="M9 6l6 6-6 6" />
                            </svg>
                            {it.platform ? <PlatformIcon platform={it.platform} size="sm" /> : null}
                            <span className="flex min-w-0 flex-col gap-0.5">
                              <span className="break-words text-sm font-semibold">{it.name}</span>
                              <span className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
                                {it.slug ? <span className="font-mono">{it.slug}</span> : null}
                                {it.kind ? <Pill tone={KIND_TONE[it.kind]}>{UI_LINK_KINDS.find((k) => k.id === it.kind)?.name}</Pill> : null}
                                {it.meta ? <span>{it.meta}</span> : null}
                              </span>
                            </span>
                          </button>
                        </div>
                        <div role="cell" className="flex flex-col gap-1 text-sm font-semibold text-gray-900">
                          <span className="tabular-nums">{n(clicks)}</span>
                          {row ? <span className="text-xs font-normal text-gray-500">{plural(visitors, 'visitor')}</span> : null}
                          <div className="h-1 w-[72px] rounded-full bg-gray-100">
                            <div className="h-1 rounded-full bg-itutor-green" style={{ width: `${Math.round((clicks / maxClicks) * 100)}%` }} />
                          </div>
                        </div>
                        <div role="cell" className="text-sm font-semibold tabular-nums text-gray-900">{n(signups)}</div>
                        <div role="cell" className="text-sm font-semibold tabular-nums text-emerald-800">{paidOn ? n(paid) : '—'}</div>
                        <div role="cell" className="text-sm font-semibold tabular-nums text-gray-900">{paidOn ? n(sum(it.src, (r) => r.free_joins)) : '—'}</div>
                        <div role="cell" className="text-sm text-gray-600">{paidOn ? pct(paid, signups) : '—'}</div>
                        <div role="cell">
                          {row ? (
                            <button type="button" onClick={() => void copy(row.code)} className="rounded-lg border border-gray-300 bg-white px-2.5 py-1 text-xs font-semibold text-gray-800 hover:bg-gray-50">
                              {copied === row.code ? 'Copied' : 'Copy link'}
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {open ? (
                        <div role="row" className="flex flex-wrap items-start gap-x-10 gap-y-4 bg-gray-50 py-4 pl-[52px] pr-5 text-sm">
                          {row ? (
                            <>
                              <Detail label="Type" value={linkKindName(row.kind)} />
                              <Detail label="Visitors" value={n(row.visitors)} />
                              <Detail label="Signups by role" value={`${row.signups_student} students · ${row.signups_parent} parents · ${row.signups_tutor} tutors`} />
                              <Detail label="Paid joins" value={paidOn ? `${n(row.paid_joins_confirmed)} confirmed · ${n(row.paid_joins_pending)} pending · ${n(row.paid_joins_active)} still paying` : '—'} />
                              <Detail label="Sends people to" value={destinationLabel(row.landing_path)} />
                              <div className="ml-auto">
                                <button
                                  type="button"
                                  disabled={busyCode === row.code}
                                  onClick={() => void setActive(row, !row.active)}
                                  className="min-h-[40px] rounded-lg bg-red-50 px-3 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-40"
                                >
                                  {row.active ? 'Deactivate link' : 'Reactivate link'}
                                </button>
                              </div>
                            </>
                          ) : (
                            <>
                              <Detail label="Links" value={String(it.src.length)} />
                              <Detail label="Includes" value={it.src.map((r) => `/r/${r.code}`).join(', ')} />
                              <Detail label="Paid joins" value={paidOn ? `${n(sum(it.src, (r) => r.paid_joins_confirmed))} confirmed · ${n(sum(it.src, (r) => r.paid_joins_active))} still paying` : '—'} />
                            </>
                          )}
                        </div>
                      ) : null}
                    </div>
                  );
                })}

                {items.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 border-t border-gray-200 px-5 py-12 text-center">
                    <p className="text-sm text-gray-600">No links match these filters yet.</p>
                    {hasFilters ? (
                      <button type="button" onClick={() => { setKind('all'); setQuery(''); }} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-semibold text-gray-800">
                        Clear filters
                      </button>
                    ) : (
                      <Link href="/admin/link-tracking/new" className="rounded-lg bg-itutor-green px-3 py-1.5 text-sm font-semibold text-white">
                        New link
                      </Link>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
            <div className="px-5 pb-4">
              <ShowMoreFooter {...shown} noun={group === 'links' ? 'links' : group === 'owners' ? 'owners' : 'platforms'} />
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div role="cell" className="max-w-md">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-0.5 break-words font-semibold text-gray-900">{value}</div>
    </div>
  );
}
