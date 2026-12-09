'use client';

/**
 * New attribution link (Dec 2026 redesign): pick what the link is for, name
 * it, and see how it will appear. Only fields that apply are shown:
 *   - Our channel: Instagram, TikTok or Facebook
 *   - Campaign: any platform, and an optional campaign name
 *   - Person (content creator or individual) and School: General, no platform
 * After creating, the admin is prompted to copy the link.
 */

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Pill } from '@/components/admin/demand/DemandUi';
import {
  LINK_CODE_PATTERN,
  LINK_DESTINATIONS,
  LINK_PLATFORMS,
  OTHER_PLATFORM,
  UI_LINK_KINDS,
  destinationLabel,
  platformName,
  suggestLinkCode,
  type LinkKind,
  type UiLinkKind,
} from '@/lib/analytics/campaignLinks';

const TONE: Record<UiLinkKind, 'gray' | 'amber' | 'green' | 'blue'> = { channel: 'gray', campaign: 'amber', person: 'green', school: 'blue' };
type Role = 'creator' | 'individual';

export default function NewLinkForm({ origin }: { origin: string }) {
  const [ui, setUi] = useState<UiLinkKind>('channel');
  const [role, setRole] = useState<Role>('creator');
  const [platform, setPlatform] = useState<string>('instagram');
  const [name, setName] = useState('');
  const [owner, setOwner] = useState('');
  const [campaign, setCampaign] = useState('');
  const [code, setCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [destination, setDestination] = useState('');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const needsOwner = ui === 'person' || ui === 'school';
  const hasPlatform = ui === 'channel' || ui === 'campaign';
  const platforms = useMemo(
    () => (ui === 'channel' ? LINK_PLATFORMS.map((p) => p.id as string) : [...LINK_PLATFORMS.map((p) => p.id as string), OTHER_PLATFORM]),
    [ui]
  );
  const kind: LinkKind = ui === 'channel' ? 'social' : ui === 'campaign' ? 'campaign' : ui === 'school' ? 'school_lead' : role;
  const effectivePlatform = hasPlatform ? platform : OTHER_PLATFORM;

  useEffect(() => {
    if (hasPlatform && !platforms.includes(platform)) setPlatform(platforms[0]);
  }, [hasPlatform, platforms, platform]);

  useEffect(() => {
    if (codeEdited) return;
    const base = kind === 'social' ? platform : kind.replace('_', '-');
    setCode(suggestLinkCode(base, owner || name));
  }, [kind, platform, owner, name, codeEdited]);

  const valid = name.trim().length > 0 && LINK_CODE_PATTERN.test(code) && (!needsOwner || owner.trim().length > 0);
  const status = !name.trim() ? 'Add a link name to continue.' : needsOwner && !owner.trim() ? 'Add who owns this link.' : !LINK_CODE_PATTERN.test(code) ? 'The link ending can use lowercase letters, numbers, - and _.' : 'Ready to create.';
  const path = `/r/${code || 'your-link'}`;
  const metaParts = [
    owner.trim(),
    ui === 'person' ? (role === 'creator' ? 'Content creator' : 'Individual') : '',
    hasPlatform ? (platform === OTHER_PLATFORM ? 'Other / offline' : platformName(platform)) : 'General',
  ].filter(Boolean);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const res = await fetch('/api/admin/campaign-links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind,
        platform: effectivePlatform,
        label: name.trim(),
        owner_name: needsOwner ? owner.trim() : null,
        campaign: ui === 'campaign' ? campaign.trim() || null : null,
        code,
        landing_path: destination || null,
      }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(json?.error ?? 'Could not create the link');
      return;
    }
    setCreated(code);
    setCopied(false);
  };

  const copyLink = async () => {
    const url = `${origin}/r/${created}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      window.prompt('Copy this link', url);
    }
  };

  const reset = () => {
    setCreated(null);
    setName('');
    setOwner('');
    setCampaign('');
    setCodeEdited(false);
    setError(null);
  };

  const input = 'mt-1.5 w-full min-h-[44px] rounded-lg border border-gray-300 bg-white px-3 text-sm font-normal text-gray-900';
  const lbl = 'block text-sm font-semibold text-gray-900';

  if (created) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 shadow-sm" role="status">
        <h2 className="text-lg font-semibold text-emerald-900">Link created. Copy it now and send it to them.</h2>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 break-all rounded-lg bg-white px-3 py-2.5 font-mono text-sm text-gray-900">{origin}/r/{created}</span>
          <button type="button" onClick={() => void copyLink()} className="min-h-[44px] rounded-lg bg-itutor-green px-5 text-sm font-semibold text-white">
            {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link href="/admin/link-tracking" className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-800">Back to Attribution Links</Link>
          <button type="button" onClick={reset} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-800">Create another</button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-start gap-8">
      <div className="min-w-0 flex-[1_1_560px] rounded-xl border border-gray-200 bg-white p-7 shadow-sm">
        <div className="flex flex-col gap-6">
          <div role="group" aria-labelledby="kindlabel" className="flex flex-col gap-2">
            <div id="kindlabel" className="text-sm font-semibold text-gray-900">What is this link for?</div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3">
              {UI_LINK_KINDS.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  aria-pressed={ui === k.id}
                  onClick={() => { setUi(k.id); setPlatform(k.id === 'channel' || k.id === 'campaign' ? 'instagram' : OTHER_PLATFORM); }}
                  className={`flex flex-col items-start gap-1 rounded-xl border-2 px-4 py-3.5 text-left text-gray-900 ${ui === k.id ? 'border-itutor-green bg-emerald-50' : 'border-gray-200 bg-white hover:bg-gray-50'}`}
                >
                  <span className="text-sm font-semibold">{k.name}</span>
                  <span className="text-xs leading-snug text-gray-600">{k.help}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-5">
            <label className={lbl}>
              Link name
              <input className={input} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="e.g. Form 5 flyer, January" />
            </label>
            {needsOwner ? (
              <label className={lbl}>
                {ui === 'school' ? 'School lead' : "Person's name"}
                <input className={input} value={owner} onChange={(e) => setOwner(e.target.value)} maxLength={120} placeholder="Name" />
              </label>
            ) : null}
            {ui === 'person' ? (
              <label className={lbl}>
                Role
                <select className={input} value={role} onChange={(e) => setRole(e.target.value as Role)}>
                  <option value="creator">Content creator</option>
                  <option value="individual">Individual</option>
                </select>
              </label>
            ) : null}
          </div>

          {hasPlatform ? (
            <div role="group" aria-labelledby="platlabel" className="flex flex-col gap-2">
              <div id="platlabel" className="text-sm font-semibold text-gray-900">Platform</div>
              <div className="flex flex-wrap gap-2">
                {platforms.map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={platform === p}
                    onClick={() => setPlatform(p)}
                    className={`min-h-[44px] rounded-full border px-[18px] text-sm font-medium ${platform === p ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-900 hover:bg-gray-50'}`}
                  >
                    {p === OTHER_PLATFORM ? 'Other / offline' : platformName(p)}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-sm text-gray-600">
              {ui === 'school' ? 'School links' : 'Person links'} are <b>General</b>: one link shows everything they bring in, whatever platform it is shared on.
            </p>
          )}

          <label className={lbl}>
            Link ending
            <input
              className={`${input} font-mono`}
              value={code}
              onChange={(e) => { setCode(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '')); setCodeEdited(true); }}
              maxLength={64}
            />
            <span className="mt-1 block text-xs font-normal text-gray-600">Your link will be {path}. It can&apos;t be changed after it&apos;s created.</span>
          </label>

          <div className="flex flex-col gap-4">
            <button type="button" aria-expanded={more} onClick={() => setMore((v) => !v)} className="inline-flex min-h-[40px] items-center gap-2 self-start text-sm font-semibold text-emerald-800">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="transition-transform" style={{ transform: `rotate(${more ? 90 : 0}deg)` }}>
                <path d="M9 6l6 6-6 6" />
              </svg>
              {ui === 'campaign' ? 'More options: campaign and destination' : 'More options: destination'}
            </button>
            {more ? (
              <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-5">
                {ui === 'campaign' ? (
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
              </div>
            ) : null}
          </div>

          {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}

          <div className="flex flex-wrap items-center gap-3 border-t border-gray-200 pt-5">
            <button type="button" disabled={busy || !valid} onClick={() => void submit()} className="min-h-[44px] rounded-lg bg-itutor-green px-5 text-sm font-semibold text-white disabled:opacity-40">
              {busy ? 'Creating…' : 'Create link'}
            </button>
            <Link href="/admin/link-tracking" className="min-h-[44px] rounded-lg border border-gray-300 bg-white px-5 py-3 text-sm font-semibold text-gray-800">Cancel</Link>
            <span className="text-xs text-gray-600">{status}</span>
          </div>
        </div>
      </div>

      <aside aria-label="Preview" className="min-w-[280px] flex-[0_1_360px]">
        <div className="flex flex-col gap-4 rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">How it will appear</div>
          <div className="flex flex-col gap-2">
            <div className="break-words text-xl font-bold text-gray-900">{name.trim() || 'Untitled link'}</div>
            <div className="break-all font-mono text-sm text-gray-900">{path}</div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
              <Pill tone={TONE[ui]}>{UI_LINK_KINDS.find((k) => k.id === ui)?.name}</Pill>
              <span>{metaParts.join(' · ')}</span>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3 rounded-xl bg-gray-50 p-4">
            {['Clicks', 'Signups', 'Paid joins'].map((l) => (
              <div key={l}>
                <div className="text-xl font-bold text-gray-900">0</div>
                <div className="text-xs text-gray-600">{l}</div>
              </div>
            ))}
          </div>
          <div className="text-sm"><span className="text-gray-600">Sends people to</span> {destinationLabel(destination || null)}</div>
        </div>
      </aside>
    </div>
  );
}
