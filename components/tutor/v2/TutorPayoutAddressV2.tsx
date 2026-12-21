'use client';

/**
 * Payout address: the tutor's home address, one field per line in the order a
 * delivery form asks for it (line 1, line 2, city, region, postcode, country).
 * Reached from the Payout account sheet on Wallet; Save returns there.
 *
 * Saved onto the payout account (POST /api/tutor/payout-address). A tutor who
 * has not set up the bank details yet has no account row to save onto, so the
 * address is kept as a draft in sessionStorage; Wallet sends it with the bank
 * details when they save the sheet.
 */

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from '@phosphor-icons/react';
import { Button, Card } from '@/components/ui';
import { cn } from '@/lib/utils';
import { useProfile } from '@/lib/hooks/useProfile';
import {
  ADDRESS_DRAFT_KEY,
  ADDRESS_LIMITS,
  COUNTRIES,
  EMPTY_ADDRESS,
  TT_REGIONS,
  addressMissing,
  sanitizeAddress,
  type PayoutAddress,
} from '@/lib/tutor/payoutAddress';
import TutorV2Shell from './TutorV2Shell';

const inputCls =
  'w-full rounded-ds-btn bw-hair border-border bg-surface-card px-ds-3 py-[10px] font-body text-[16px] text-ink placeholder:text-ink-muted focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink disabled:opacity-60';

function Field({ label, optional, hint, children }: { label: string; optional?: boolean; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-ds-2">
      <span className="text-[14px] font-extrabold text-ink">
        {label}
        {optional ? <span className="font-bold text-ink-muted"> (optional)</span> : null}
      </span>
      {children}
      {hint ? <span className="text-[13px] leading-[18px] text-ink-muted">{hint}</span> : null}
    </label>
  );
}

export default function TutorPayoutAddressV2() {
  const router = useRouter();
  const { profile, loading: profileLoading } = useProfile();
  const [a, setA] = useState<PayoutAddress>(EMPTY_ADDRESS);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!profileLoading && (!profile || profile.role !== 'tutor')) router.push('/login');
  }, [profile, profileLoading, router]);

  // Start from the draft (set when the sheet was left half-filled), else the
  // saved address; an older single-line address becomes line 1 to edit.
  useEffect(() => {
    if (!profile?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const raw = sessionStorage.getItem(ADDRESS_DRAFT_KEY);
        if (raw) {
          if (!cancelled) setA({ ...EMPTY_ADDRESS, ...sanitizeAddress(JSON.parse(raw)) });
          return;
        }
      } catch {
        /* a bad draft is ignored */
      }
      try {
        const res = await fetch('/api/tutor/payout-address', { cache: 'no-store' });
        if (!res.ok) return;
        const j = (await res.json()) as { address: PayoutAddress | null; legacy: string | null };
        if (cancelled) return;
        if (j.address) setA({ ...EMPTY_ADDRESS, ...j.address });
        else if (j.legacy) setA({ ...EMPTY_ADDRESS, line1: j.legacy.slice(0, ADDRESS_LIMITS.line1) });
      } finally {
        if (!cancelled) setReady(true);
      }
    })().finally(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [profile?.id]);

  const set = (k: keyof PayoutAddress) => (v: string) => setA((cur) => ({ ...cur, [k]: v }));
  const isTT = a.country === 'Trinidad and Tobago';
  const problem = addressMissing(sanitizeAddress(a));

  const goBack = () => router.push('/tutor/wallet?payout=1');

  const save = async () => {
    if (problem || saving) return;
    setSaving(true);
    setErr(null);
    const clean = sanitizeAddress(a);
    try {
      const res = await fetch('/api/tutor/payout-address', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: clean }),
      });
      if (res.status === 409) {
        // No payout account yet: hold the address until the bank details are saved.
        sessionStorage.setItem(ADDRESS_DRAFT_KEY, JSON.stringify(clean));
        goBack();
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'That did not save. Try again.');
      sessionStorage.removeItem(ADDRESS_DRAFT_KEY);
      goBack();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That did not save. Try again.');
      setSaving(false);
    }
  };

  return (
    <TutorV2Shell title="Payout address">
      <div className="flex flex-col gap-ds-4 lg:max-w-[560px]">
        <div className="flex flex-col gap-ds-2">
          <Link
            href="/tutor/wallet?payout=1"
            className="ds-link inline-flex w-fit items-center gap-ds-1 text-[14px] font-extrabold text-ink-muted"
          >
            <ArrowLeft size={20} weight="bold" aria-hidden /> Payout account
          </Link>
          <h1 className="ds-page-title m-0 font-display font-extrabold text-ink">Payout address</h1>
          <p className="m-0 text-[15px] leading-[21px] text-ink-muted">
            Your home address, as your bank has it. It is kept with your payout account and only used to pay you.
          </p>
        </div>

        <div className={cn('flex flex-col gap-ds-4', !ready && 'opacity-60')}>
          <Field label="Country">
            <select
              value={COUNTRIES.includes(a.country) ? a.country : 'Other'}
              onChange={(e) => {
                const country = e.target.value;
                // A region from the Trinidad and Tobago list means nothing elsewhere.
                setA((cur) => ({ ...cur, country, region: country === 'Trinidad and Tobago' ? cur.region : TT_REGIONS.includes(cur.region) ? '' : cur.region }));
              }}
              autoComplete="country-name"
              className={inputCls}
            >
              {COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Address line 1" hint="House or building number and street name.">
            <input
              value={a.line1}
              onChange={(e) => set('line1')(e.target.value)}
              maxLength={ADDRESS_LIMITS.line1}
              autoComplete="address-line1"
              placeholder="e.g. 12 Frederick Street"
              className={inputCls}
            />
          </Field>

          <Field label="Address line 2" optional hint="Apartment, unit, building, or a landmark.">
            <input
              value={a.line2}
              onChange={(e) => set('line2')(e.target.value)}
              maxLength={ADDRESS_LIMITS.line2}
              autoComplete="address-line2"
              placeholder="e.g. Apartment 3"
              className={inputCls}
            />
          </Field>

          <Field label="City, town or village">
            <input
              value={a.city}
              onChange={(e) => set('city')(e.target.value)}
              maxLength={ADDRESS_LIMITS.city}
              autoComplete="address-level2"
              className={inputCls}
            />
          </Field>

          <Field label={isTT ? 'Region' : 'State, province or parish'} optional={!isTT}>
            {isTT ? (
              <select value={a.region} onChange={(e) => set('region')(e.target.value)} autoComplete="address-level1" className={inputCls}>
                <option value="">Choose your region</option>
                {TT_REGIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
                {a.region && !TT_REGIONS.includes(a.region) ? <option value={a.region}>{a.region}</option> : null}
              </select>
            ) : (
              <input
                value={a.region}
                onChange={(e) => set('region')(e.target.value)}
                maxLength={ADDRESS_LIMITS.region}
                autoComplete="address-level1"
                className={inputCls}
              />
            )}
          </Field>

          <Field label="Postal code" optional>
            <input
              value={a.postcode}
              onChange={(e) => set('postcode')(e.target.value)}
              maxLength={ADDRESS_LIMITS.postcode}
              autoComplete="postal-code"
              className={inputCls}
            />
          </Field>
        </div>

        {err ? <Card tone="alert" body={err} /> : null}

        <div className="flex flex-col gap-ds-2">
          <Button variant="primary" size="lg" block disabled={!!problem || saving} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save address'}
          </Button>
          <Button variant="outline" size="lg" block disabled={saving} onClick={goBack}>
            Cancel
          </Button>
        </div>
      </div>
    </TutorV2Shell>
  );
}
