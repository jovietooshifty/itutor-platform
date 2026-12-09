'use client';

/**
 * Every attribution link in one table: school leads, creators, UGC creators,
 * campaigns and our own social links (migration 310). Filters by date, type,
 * owner and campaign; exports exactly what is on screen.
 *
 * Signups are split by account type. Per link (migration 313): paid class
 * joins, how many of those are still paying, free class joins, and signup to
 * paid conversion. "Totals by owner" rolls links up per creator, school lead
 * and individual, sorted by paid joins.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, Pill, Stat } from '@/components/admin/demand/DemandUi';
import { ShowMoreFooter, useShowMore } from '@/components/admin/ShowMore';
import PlatformBreakdown from '@/components/admin/link-tracking/PlatformBreakdown';
import {
  LINK_CODE_PATTERN,
  LINK_DESTINATIONS,
  LINK_KINDS,
  SELECTABLE_LINK_KINDS,
  LINK_PLATFORMS,
  OTHER_PLATFORM,
  OWNED_LINK_KINDS,
  GENERAL_LINK_KINDS,
  CAMPAIGN_LINK_KINDS,
  linkKindName,
  paidConversion,
  platformName,
  suggestLinkCode,
  type LinkKind,
  type LinkReportPayload,
  type LinkReportRow,
} from '@/lib/analytics/campaignLinks';

type Filters = { from: string; to: string; kind: '' | LinkKind; owner: string; campaign: string };

const EMPTY_FILTERS: Filters = { from: '', to: '', kind: '', owner: '', campaign: '' };

function query(f: Filters, extra: Record<string, string> = {}) {
  const p = new URLSearchParams({ view: 'links', ...extra });
  if (f.from) p.set('from', f.from);
  if (f.to) p.set('to', f.to);
  if (f.kind) p.set('kind', f.kind);
  if (f.owner.trim()) p.set('owner', f.owner.trim());
  if (f.campaign.trim()) p.set('campaign', f.campaign.trim());
  return `/api/admin/campaign-links?${p.toString()}`;
}

const n = (v: number | null) => (v === null ? '—' : v.toLocaleString('en-TT'));
const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`);

interface OwnerTotal {
  key: string;
  kind: LinkKind;
  owner: string;
  links: number;
  signups: number;
  paid: number;
  active: number;
  free: number;
}

function ownerTotals(rows: LinkReportRow[]): OwnerTotal[] {
  const by = new Map<string, OwnerTotal>();
  for (const r of rows) {
    if (!OWNED_LINK_KINDS.includes(r.kind) || !r.owner_name) continue;
    const key = `${r.kind}:${r.owner_name.trim().toLowerCase()}`;
    const t = by.get(key) ?? { key, kind: r.kind, owner: r.owner_name.trim(), links: 0, signups: 0, paid: 0, active: 0, free: 0 };
    t.links += 1;
    t.signups += r.signups;
    t.paid += r.paid_joins ?? 0;
    t.active += r.paid_joins_active ?? 0;
    t.free += r.free_joins ?? 0;
    by.set(key, t);
  }
  return [...by.values()].sort((a, b) => b.paid - a.paid || b.signups - a.signups || a.owner.localeCompare(b.owner));
}

function CreateLinkForm({ onCreated, origin }: { onCreated: () => void; origin: string }) {
  const [kind, setKind] = useState<LinkKind>('school_lead');
  const [platform, setPlatform] = useState<string>(OTHER_PLATFORM);
  const [label, setLabel] = useState('');
  const [owner, setOwner] = useState('');
  const [campaign, setCampaign] = useState('');
  const [code, setCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [destination, setDestination] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [copiedNew, setCopiedNew] = useState(false);

  const copyCreated = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedNew(true);
    } catch {
      window.prompt('Copy this link', url);
    }
  };

  const needsOwner = OWNED_LINK_KINDS.includes(kind);
  // Each type only asks for what applies to it: school leads and individuals
  // are "General" (no platform), and only campaign / creator links take a campaign.
  const isGeneral = GENERAL_LINK_KINDS.includes(kind);
  const takesCampaign = CAMPAIGN_LINK_KINDS.includes(kind);
  const platforms =
    kind === 'social'
      ? LINK_PLATFORMS.map((p) => p.id as string)
      : isGeneral
        ? [OTHER_PLATFORM]
        : [OTHER_PLATFORM, ...LINK_PLATFORMS.map((p) => p.id as string)];

  // Suggest an ending from the owner or name until the user types their own.
  useEffect(() => {
    if (codeEdited) return;
    const base = kind === 'social' ? platform : kind.replace('_', '-');
    setCode(suggestLinkCode(base, owner || label));
  }, [kind, platform, owner, label, codeEdited]);

  useEffect(() => {
    if (!platforms.includes(platform)) setPlatform(platforms[0]);
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const valid = label.trim().length > 0 && LINK_CODE_PATTERN.test(code) && (!needsOwner || owner.trim().length > 0);

  const submit = async () => {
    setBusy(true);
    setMessage(null);
    const res = await fetch('/api/admin/campaign-links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind,
        platform,
        label: label.trim(),
        owner_name: owner.trim() || null,
        campaign: takesCampaign ? campaign.trim() || null : null,
        code,
        landing_path: destination || null,
      }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMessage({ tone: 'error', text: json?.error ?? 'Could not create the link' });
      return;
    }
    setMessage(null);
    setCreated(code);
    setCopiedNew(false);
    setLabel('');
    setOwner('');
    setCodeEdited(false);
    onCreated();
  };

  const input = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900';
  const lbl = 'block text-xs font-semibold text-gray-700';

  return (
    <div className="rounded-lg border border-gray-200 p-4">
      <h3 className="text-sm font-semibold text-gray-900">New link</h3>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className={lbl}>
          Type
          <select className={input} value={kind} onChange={(e) => setKind(e.target.value as LinkKind)}>
            {SELECTABLE_LINK_KINDS.map((k) => (
              <option key={k.id} value={k.id}>{k.name}</option>
            ))}
          </select>
          <span className="mt-1 block font-normal text-gray-500">{LINK_KINDS.find((k) => k.id === kind)?.hint}</span>
        </label>
        <label className={lbl}>
          {kind === 'school_lead' ? 'School lead' : kind === 'creator' ? 'Creator' : kind === 'individual' ? 'Person' : 'Owner (optional)'}
          <input className={input} value={owner} onChange={(e) => setOwner(e.target.value)} maxLength={120} placeholder={kind === 'school_lead' ? 'e.g. Ms Ramdeen, QRC' : 'Name'} />
        </label>
        <label className={lbl}>
          Name
          <input className={input} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} placeholder="e.g. Form 5 flyer, January" />
        </label>
        <label className={lbl}>
          Platform
          {isGeneral ? (
            <div className={`${input} bg-gray-50 text-gray-600`}>General</div>
          ) : (
            <select className={input} value={platform} onChange={(e) => setPlatform(e.target.value)}>
              {platforms.map((p) => (
                <option key={p} value={p}>{p === OTHER_PLATFORM ? 'Other / offline' : platformName(p)}</option>
              ))}
            </select>
          )}
        </label>
        {takesCampaign ? (
          <label className={lbl}>
            Campaign (optional)
            <input className={input} value={campaign} onChange={(e) => setCampaign(e.target.value)} maxLength={120} placeholder="e.g. Back to school 2027" />
          </label>
        ) : null}
        <label className={lbl}>
          Sends people to
          <select className={input} value={destination} onChange={(e) => setDestination(e.target.value)}>
            {LINK_DESTINATIONS.map((d) => (
              <option key={d.path ?? 'default'} value={d.path ?? ''}>{d.label}</option>
            ))}
          </select>
        </label>
        <label className={`${lbl} sm:col-span-2 lg:col-span-3`}>
          Link ending
          <div className="mt-1 flex items-center gap-1">
            <span className="text-sm text-gray-500">/r/</span>
            <input
              className="w-full max-w-sm rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm text-gray-900"
              value={code}
              onChange={(e) => { setCode(e.target.value.toLowerCase()); setCodeEdited(true); }}
              maxLength={64}
            />
          </div>
          {code && !LINK_CODE_PATTERN.test(code) ? (
            <span className="mt-1 block font-normal text-red-600">Lowercase letters, numbers, - and _ only.</span>
          ) : null}
        </label>
      </div>
      {created ? (
        <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3" role="status">
          <p className="text-sm font-semibold text-emerald-900">Link created. Copy it now and send it to them.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 break-all rounded-md bg-white px-3 py-2 font-mono text-sm text-gray-900">
              {origin}/r/{created}
            </span>
            <button
              type="button"
              onClick={() => void copyCreated(`${origin}/r/${created}`)}
              className="rounded-lg bg-itutor-green px-4 py-2 text-sm font-semibold text-white"
            >
              {copiedNew ? 'Copied' : 'Copy link'}
            </button>
            <button type="button" onClick={() => setCreated(null)} className="text-sm text-gray-600 underline">
              Dismiss
            </button>
          </div>
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy || !valid}
          onClick={() => void submit()}
          className="rounded-lg bg-itutor-green px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
        >
          {busy ? 'Creating…' : 'Create link'}
        </button>
        {message ? (
          <span className={`text-sm ${message.tone === 'ok' ? 'text-itutor-green' : 'text-red-600'}`}>{message.text}</span>
        ) : null}
      </div>
    </div>
  );
}

export default function AttributionLinksPanel({ origin }: { origin: string }) {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<Filters>(EMPTY_FILTERS);
  const [data, setData] = useState<LinkReportPayload | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed' | 'unavailable'>('loading');
  const [showCreate, setShowCreate] = useState(false);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [platformFilter, setPlatformFilter] = useState<string | null>(null);

  const load = useCallback(async (f: Filters) => {
    setState('loading');
    try {
      const res = await fetch(query(f), { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error();
      if (json.unavailable) { setState('unavailable'); return; }
      setData(json as LinkReportPayload);
      setState('ready');
    } catch {
      setState('failed');
    }
  }, []);

  useEffect(() => { void load(applied); }, [applied, load]);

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
    void load(applied);
  };

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(`${origin}/r/${code}`);
      setCopied(code);
      setTimeout(() => setCopied((c) => (c === code ? null : c)), 1500);
    } catch {
      window.prompt('Copy this link', `${origin}/r/${code}`);
    }
  };

  const totals = useMemo(() => {
    const rows = data?.rows ?? [];
    const sum = (f: (r: LinkReportRow) => number | null) => rows.reduce((a, r) => a + (f(r) ?? 0), 0);
    const signups = sum((r) => r.signups);
    const paid = sum((r) => r.paid_joins);
    return {
      clicks: sum((r) => r.clicks),
      visitors: sum((r) => r.visitors),
      signups,
      paid,
      confirmed: sum((r) => r.paid_joins_confirmed),
      active: sum((r) => r.paid_joins_active),
      free: sum((r) => r.free_joins),
      conversion: signups > 0 ? paid / signups : null,
    };
  }, [data]);
  const owners = useMemo(() => ownerTotals(data?.rows ?? []), [data]);
  const tableRows = useMemo(
    () => (data?.rows ?? []).filter((r) => !platformFilter || r.platform === platformFilter),
    [data, platformFilter],
  );
  const linkRows = useShowMore(tableRows);
  const ownerRows = useShowMore(owners, 10);

  const paid = data?.paid_joins_available === true;
  const input = 'mt-1 w-full rounded-lg border border-gray-300 px-2 py-1.5 text-sm text-gray-900';
  const lbl = 'block text-xs font-semibold text-gray-700';

  return (
    <Card
      title="Attribution links"
      subtitle="School leads, creators, UGC creators, campaigns and our own social links, with the signups and paid joins each one brought in."
      action={
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="rounded-lg bg-itutor-green px-3 py-1.5 text-sm font-semibold text-white"
        >
          {showCreate ? 'Close' : 'New link'}
        </button>
      }
    >
      {showCreate ? <div className="mb-4"><CreateLinkForm origin={origin} onCreated={() => void load(applied)} /></div> : null}

      <div className="grid gap-3 rounded-lg bg-gray-50 p-3 sm:grid-cols-3 lg:grid-cols-6">
        <label className={lbl}>
          From
          <input type="date" className={input} value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
        </label>
        <label className={lbl}>
          To
          <input type="date" className={input} value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
        </label>
        <label className={lbl}>
          Type
          <select className={input} value={filters.kind} onChange={(e) => setFilters({ ...filters, kind: e.target.value as Filters['kind'] })}>
            <option value="">All types</option>
            {SELECTABLE_LINK_KINDS.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
        </label>
        <label className={lbl}>
          Creator or lead
          <input className={input} value={filters.owner} onChange={(e) => setFilters({ ...filters, owner: e.target.value })} placeholder="Any" />
        </label>
        <label className={lbl}>
          Campaign
          <input className={input} value={filters.campaign} onChange={(e) => setFilters({ ...filters, campaign: e.target.value })} placeholder="Any" />
        </label>
        <div className="flex items-end gap-2">
          <button type="button" onClick={() => setApplied(filters)} className="rounded-lg bg-gray-900 px-3 py-1.5 text-sm font-semibold text-white">
            Apply
          </button>
          <button type="button" onClick={() => { setFilters(EMPTY_FILTERS); setApplied(EMPTY_FILTERS); }} className="text-sm text-gray-600 underline">
            Clear
          </button>
        </div>
      </div>

      {state === 'unavailable' ? (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Link types are not set up on this environment yet (migration 310).
        </p>
      ) : state === 'failed' ? (
        <p className="mt-4 text-sm text-red-600">
          Could not load the links. <button type="button" className="underline" onClick={() => void load(applied)}>Try again</button>
        </p>
      ) : !data ? (
        <p className="mt-4 text-sm text-gray-500">Loading…</p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="Clicks" value={n(totals.clicks)} hint={`${n(totals.visitors)} visitors`} />
            <Stat label="Signups" value={n(totals.signups)} />
            <Stat label="Paid class joins" value={paid ? n(totals.paid) : '—'} tone="green" hint={paid ? `${n(totals.confirmed)} confirmed · ${n(totals.active)} still paying` : undefined} />
            <Stat label="Free class joins" value={paid ? n(totals.free) : '—'} hint="Joined a class without paying" />
            <Stat label="Signup → paid" value={paid ? pct(totals.conversion) : '—'} hint="Paid joins per signup" />
          </div>
          <p className="mt-2 text-xs text-gray-500">
            Clicks count every time a link is opened, repeats included. Visitors count distinct
            browsers. Signups and joins are credited to the link a person first arrived through.
          </p>

          <PlatformBreakdown
            rows={data.rows}
            paid={paid}
            selected={platformFilter}
            onSelect={setPlatformFilter}
            onCopy={(code) => void copy(code)}
            copied={copied}
          />

          {paid && owners.length > 0 ? (
            <div className="mt-5">
              <h3 className="text-sm font-semibold text-gray-900">Totals by owner</h3>
              <p className="text-xs text-gray-500">Creators, school leads and individuals, every link they own added up. Sorted by paid joins.</p>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 text-left text-xs uppercase tracking-wide text-gray-500">
                      <th className="py-2 pr-3">Owner</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3 text-right">Links</th>
                      <th className="py-2 pr-3 text-right">Signups</th>
                      <th className="py-2 pr-3 text-right">Paid joins</th>
                      <th className="py-2 pr-3 text-right">Still paying</th>
                      <th className="py-2 pr-3 text-right">Free joins</th>
                      <th className="py-2 pr-3 text-right">Signup → paid</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ownerRows.visible.map((o) => (
                      <tr key={o.key} className="border-b border-gray-100">
                        <td className="py-2 pr-3 font-medium text-gray-900 break-words">{o.owner}</td>
                        <td className="py-2 pr-3"><Pill tone={o.kind === 'school_lead' ? 'blue' : 'gray'}>{linkKindName(o.kind)}</Pill></td>
                        <td className="py-2 pr-3 text-right tabular-nums">{n(o.links)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{n(o.signups)}</td>
                        <td className="py-2 pr-3 text-right font-semibold tabular-nums">{n(o.paid)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{n(o.active)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{n(o.free)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{pct(o.signups > 0 ? o.paid / o.signups : null)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ShowMoreFooter {...ownerRows} noun="owners" />
            </div>
          ) : null}

          <div className="mt-4 flex items-center justify-between gap-2">
            <p className="text-xs text-gray-500">
              {tableRows.length} link{tableRows.length === 1 ? '' : 's'}
              {platformFilter ? (
                <>
                  {' '}on {platformFilter === OTHER_PLATFORM ? 'Other / offline' : platformName(platformFilter)} ·{' '}
                  <button type="button" className="font-semibold text-itutor-green underline" onClick={() => setPlatformFilter(null)}>
                    Show all platforms
                  </button>
                </>
              ) : null}
              {state === 'loading' ? ' · updating…' : ''}
              {!paid ? ' · paid joins appear once the paid-join record is set up' : ''}
            </p>
            <a href={query(applied, { format: 'csv' })} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-semibold">
              Export CSV
            </a>
          </div>

          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[1100px] text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-xs uppercase tracking-wide text-gray-500">
                  <th className="py-2 pr-3">Link</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Owner · campaign</th>
                  <th className="py-2 pr-3 text-right" title="Every open · distinct browsers">Clicks</th>
                  <th className="py-2 pr-3 text-right" title="Students · parents · tutors">Signups (S · P · T)</th>
                  {paid ? <th className="py-2 pr-3 text-right" title="All paid class joins, with how many are still paying">Paid joins</th> : null}
                  {paid ? <th className="py-2 pr-3 text-right" title="Joined a class without paying">Free joins</th> : null}
                  {paid ? <th className="py-2 pr-3 text-right" title="Paid joins per signup">Signup → paid</th> : null}
                  <th className="py-2 pr-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {linkRows.visible.map((r) => (
                  <tr key={r.code} className="border-b border-gray-100 align-top">
                    <td className="py-2 pr-3">
                      <div className="font-mono text-gray-900 break-all">/r/{r.code}</div>
                      <div className="text-xs text-gray-500 break-words">
                        {r.label ?? (r.is_primary ? 'Main link' : '')}
                        {r.platform !== OTHER_PLATFORM ? ` · ${platformName(r.platform)}` : ''}
                      </div>
                      <button type="button" className="text-xs font-semibold text-itutor-green" onClick={() => void copy(r.code)}>
                        {copied === r.code ? 'Copied' : 'Copy link'}
                      </button>
                    </td>
                    <td className="py-2 pr-3">
                      <Pill tone={r.kind === 'school_lead' ? 'blue' : 'gray'}>{linkKindName(r.kind)}</Pill>
                    </td>
                    <td className="py-2 pr-3 text-gray-700">
                      <div className="break-words">{r.owner_name ?? '—'}</div>
                      {r.campaign ? <div className="text-xs text-gray-500 break-words">{r.campaign}</div> : null}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {n(r.clicks)}
                      <span className="block text-xs text-gray-500">{n(r.visitors)} visitors</span>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      <span className="font-semibold">{n(r.signups)}</span>
                      <span className="block text-xs text-gray-500">{r.signups_student} · {r.signups_parent} · {r.signups_tutor}</span>
                    </td>
                    {paid ? (
                      <td className="py-2 pr-3 text-right tabular-nums">
                        <span className="font-semibold">{n(r.paid_joins)}</span>
                        <span className="block text-xs text-gray-500">{n(r.paid_joins_confirmed)} confirmed · {n(r.paid_joins_active)} paying</span>
                      </td>
                    ) : null}
                    {paid ? <td className="py-2 pr-3 text-right tabular-nums">{n(r.free_joins)}</td> : null}
                    {paid ? <td className="py-2 pr-3 text-right tabular-nums">{pct(paidConversion(r))}</td> : null}
                    <td className="py-2 pr-3">
                      {r.active ? <Pill tone="green">Active</Pill> : <Pill>Inactive</Pill>}
                      <button
                        type="button"
                        disabled={busyCode === r.code}
                        onClick={() => void setActive(r, !r.active)}
                        className="ml-2 text-xs font-semibold text-gray-600 underline disabled:opacity-40"
                      >
                        {r.active ? 'Deactivate' : 'Reactivate'}
                      </button>
                    </td>
                  </tr>
                ))}
                {tableRows.length === 0 ? (
                  <tr><td colSpan={paid ? 9 : 6} className="py-6 text-center text-gray-500">No links match.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <ShowMoreFooter {...linkRows} noun="links" />
        </>
      )}
    </Card>
  );
}
