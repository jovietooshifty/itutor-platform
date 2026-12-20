'use client';

/**
 * Tutor Wallet, new UI — /tutor/wallet. Canvas: m20 (wallet), m20b (no payout
 * account), d08 (desktop), m31 (payout account sheet).
 *
 * DATA. Everything comes from the existing endpoints; no new money logic:
 * - GET /api/tutor/wallet: balances (pending = escrow, available = queued for
 *   the next bank transfer, held, debt) and up to 200 ledger rows. Class rows
 *   now carry the charged amount, the list price and the platform fee from
 *   subscription_payments, so each row shows the REAL commission, never the
 *   design's illustrative "10%".
 * - GET/POST /api/tutor/payout-account: the bank account (TTD only here).
 *
 * MAPPED FROM THE DESIGN
 * - "Next payout" = available_ttd (release_ready, in the next transfer batch).
 *   The design's "Paid automatically Fri 13 Nov" needs payout cycles, which
 *   exist only on staging (mig 266), not on this branch. The line says "on the
 *   next payout cycle" until they land.
 * - "Pending" = pending_ttd (escrow; clears 7 days after a lesson, as the old
 *   page said). Secured-spot money and admin holds are itemised under it.
 * - "Paid this month" = released rows with released_at this month.
 * - "Refunded" = reversed rows created this month; hidden at zero.
 * - Payments: phone list / desktop table with Price, Discount, Fee, You receive.
 *
 * KEPT FROM THE OLD PAGE, not in the design: the platform-debt card (money the
 * next payout batch will deduct). Hiding it is how a short payout becomes a
 * support ticket.
 *
 * USD PAYOUTS (migration 260, m31b). Every payout amount carries its currency.
 * A ledger row stamped USD shows its FROZEN amount_usd (rate of the day the
 * family paid); a USD row with no rate yet, and lessons not in the ledger yet,
 * show "≈ US$" at today's CBTT rate. Balances are split per currency: money
 * earned before a switch is still paid in the currency it was earned under.
 * Family-paid figures (price, discount, fee, debts) stay TT$.
 *
 * NOT BUILT: the "Coupons & scholarships" row (Grow is Insights only), failed-charge rows and
 * the "Needs your attention" card (the ledger only holds money that arrived),
 * the old per-student breakdown, projected/tentative figures and the
 * "Statements coming soon" tab.
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Bank } from '@phosphor-icons/react';
import { Button, Card, Segmented, Tag } from '@/components/ui';
import { Sheet } from '@/components/parent/v2/Sheet';
import { TT_BANKS } from '@/components/tutor/PayoutSetupModal';

/** The select's value for "My bank is not listed" (never saved; the typed bank name is). */
const BANK_OTHER = '__other__';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import {
  ADDRESS_DRAFT_KEY,
  PAYOUT_SHEET_DRAFT_KEY,
  addressComplete,
  formatAddress,
  sanitizeAddress,
  type PayoutAddress,
} from '@/lib/tutor/payoutAddress';
import { useProfile } from '@/lib/hooks/useProfile';
import { formatCbttRate, useTutorPayoutCurrency } from '@/lib/hooks/useTutorPayoutCurrency';
import TutorV2Shell from './TutorV2Shell';

const TZ = 'America/Port_of_Spain';

type RowStatus = 'in_escrow' | 'awaiting_transfer' | 'paid' | 'reversed' | 'under_review' | 'unknown';

type Row = {
  ledger_id: string;
  amount_ttd: number;
  status: RowStatus;
  created_at: string;
  released_at: string | null;
  scheduled_start_at: string | null;
  charge_amount_ttd: number | null;
  platform_fee_ttd: number | null;
  list_price_ttd?: number | null;
  student_name: string | null;
  subject_name: string | null;
  source_type: 'session' | 'subscription';
  /** Migration 260: frozen USD value; null for TTD rows and USD rows awaiting a rate. */
  amount_usd?: number | null;
  payout_currency?: Cur;
};

type Cur = 'TTD' | 'USD';

type FxRate = { rate_date: string; ttd_per_usd: number };

/** Sums of USD-stamped ledger rows (see /api/tutor/wallet). */
type UsdTotals = {
  pending_usd: number;
  available_usd: number;
  lifetime_paid_usd: number;
  held_usd: number;
  pending_ttd?: number;
  available_ttd?: number;
  held_ttd?: number;
  pending_awaiting_ttd?: number;
  available_awaiting_ttd?: number;
  held_awaiting_ttd?: number;
};

type Wallet = {
  balances: {
    pending_ttd: number;
    available_ttd: number;
    lifetime_paid_ttd: number;
    held_ttd: number;
    pending_deductions_ttd: number;
  };
  secured_held?: { totalTtd: number; students: number; earliestRelease: string | null };
  pending_deductions: { id: string; amount_ttd: number; reason: string; created_at: string }[];
  history: Row[];
  payout_currency?: Cur;
  fx_rate?: FxRate | null;
  usd?: UsdTotals;
};

type Account = {
  payout_name: string | null;
  payout_account_identifier: string | null;
  bank_name: string | null;
  branch: string | null;
  account_type: string | null;
  verified_at: string | null;
  /** Where the account holder lives, kept with the payout details. */
  address?: string | null;
  address_details?: PayoutAddress | null;
};

const STATUS: Record<RowStatus, { label: string; tone: 'brand' | 'warning' | 'outline' | 'danger' | 'dark' }> = {
  paid: { label: 'Paid', tone: 'brand' },
  awaiting_transfer: { label: 'Next payout', tone: 'dark' },
  in_escrow: { label: 'Pending', tone: 'warning' },
  under_review: { label: 'Under review', tone: 'warning' },
  reversed: { label: 'Refunded', tone: 'danger' },
  unknown: { label: 'Processing', tone: 'outline' },
};

const DEBT_REASON: Record<string, string> = {
  student_removal_refund: 'Student removal refund',
  chargeback: 'Chargeback',
  cash_commission: 'iTutor share of a cash payment',
};

function amount(n: number, cur: Cur): string {
  const v = n.toLocaleString('en-TT', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
  return `${cur === 'USD' ? 'US$' : 'TT$'}${v}`;
}

function ttd(n: number): string {
  return amount(n, 'TTD');
}

function usd(n: number): string {
  return amount(n, 'USD');
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** A TTD amount not yet converted, shown at today's rate ("≈ US$12.50"), or in TT$ when there is no rate. */
function approxUsd(ttdAmount: number, rate: FxRate | null): string {
  return rate ? `≈ ${usd(r2(ttdAmount / rate.ttd_per_usd))}` : ttd(ttdAmount);
}

/** One row's payout in the currency it will be paid in. */
function rowPayout(r: Row, rate: FxRate | null): { text: string; pending: boolean } {
  if (r.payout_currency === 'USD') {
    if (r.amount_usd != null) return { text: usd(r.amount_usd), pending: false };
    return { text: approxUsd(r.amount_ttd, rate), pending: true };
  }
  return { text: ttd(r.amount_ttd), pending: false };
}

const RATE_PENDING_NOTE = 'US$ amount locks at the CBTT rate for the day the family paid';

/**
 * Money split by the currency it is paid in. usd = frozen US$ total;
 * awaitingTtd = USD money with no frozen rate yet; ttd = money paid in TTD.
 */
type Parts = { usd: number; awaitingTtd: number; ttd: number; hasUsd: boolean };

/** A balance: the TTD aggregate minus the TTD value of its USD rows is still paid in TTD. */
function balanceParts(balanceTtd: number, usdAmount: number, usdRowsTtd: number, awaitingTtd: number): Parts {
  return {
    usd: r2(usdAmount),
    awaitingTtd: r2(awaitingTtd),
    ttd: Math.max(0, r2(balanceTtd - usdRowsTtd)),
    hasUsd: usdRowsTtd > 0.004,
  };
}

function rowParts(rows: Row[]): Parts {
  const p: Parts = { usd: 0, awaitingTtd: 0, ttd: 0, hasUsd: false };
  for (const r of rows) {
    if (r.payout_currency === 'USD') {
      p.hasUsd = true;
      if (r.amount_usd != null) p.usd += r.amount_usd;
      else p.awaitingTtd += r.amount_ttd;
    } else p.ttd += r.amount_ttd;
  }
  return { ...p, usd: r2(p.usd), awaitingTtd: r2(p.awaitingTtd), ttd: r2(p.ttd) };
}

/**
 * Headline + notes for split money. The headline is in the tutor's current
 * payout currency; the other currency, and USD still waiting on its rate,
 * are listed underneath so no amount is ever shown without its currency.
 */
function partsView(p: Parts, cur: Cur, rate: FxRate | null): { value: string; notes: string[] } {
  if (!p.hasUsd) {
    return {
      value: ttd(p.ttd),
      notes: cur === 'USD' && p.ttd > 0 ? ['Earned before you switched to USD, so paid in TTD'] : [],
    };
  }
  const awaiting = p.awaitingTtd > 0 ? approxUsd(p.awaitingTtd, rate) : null;
  const usdMain = p.usd > 0 || !awaiting;
  const usdText = usdMain ? usd(p.usd) : awaiting!;
  if (cur === 'USD' || p.ttd === 0) {
    const notes: string[] = [];
    if (usdMain && awaiting) notes.push(`+ ${awaiting} more once the CBTT rate for its payment day is in`);
    if (!usdMain) notes.push(RATE_PENDING_NOTE);
    if (p.ttd > 0) notes.push(`+ ${ttd(p.ttd)} earned before you switched to USD, paid in TTD`);
    return { value: usdText, notes };
  }
  return {
    value: ttd(p.ttd),
    notes: [`+ ${usdText}${usdMain && awaiting ? ` and ${awaiting}` : ''} earned while you were paid in USD, paid in USD`],
  };
}

function day(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: TZ });
}

function rowDate(r: Row): string {
  return r.scheduled_start_at ?? r.created_at;
}

function last4(n: string | null | undefined): string {
  const d = (n ?? '').replace(/\s+/g, '');
  return d.length > 4 ? d.slice(-4) : d;
}

function monthStart(): number {
  // Month boundary in Trinidad time (AST, UTC-4, no DST).
  const now = new Date(Date.now() - 4 * 3600e3);
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) + 4 * 3600e3;
}

export default function TutorWalletV2() {
  const router = useRouter();
  const { profile, loading: profileLoading } = useProfile();
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [error, setError] = useState(false);
  const [account, setAccount] = useState<Account | null | undefined>(undefined);
  const [sheet, setSheet] = useState(false);
  const [showAll, setShowAll] = useState(false);
  // T31: the tutor's own commission rate, as the money math resolves it.
  const [commission, setCommission] = useState<{ ratePercent: number; source: string } | null>(null);

  // Profile and Settings link here with ?payout=1 to open the account sheet.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('payout') === '1') setSheet(true);
  }, []);

  useEffect(() => {
    if (!profileLoading && (!profile || profile.role !== 'tutor')) router.push('/login');
  }, [profile, profileLoading, router]);

  const load = useCallback(async () => {
    setError(false);
    try {
      const [w, a] = await Promise.all([
        fetch('/api/tutor/wallet', { cache: 'no-store' }),
        fetch('/api/tutor/payout-account', { cache: 'no-store' }),
      ]);
      if (!w.ok) throw new Error('wallet');
      setWallet((await w.json()) as Wallet);
      setAccount(a.ok ? (((await a.json()) as { account: Account | null }).account ?? null) : null);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    if (profile?.id) void load();
  }, [profile?.id, load]);

  // Separate and non-fatal: a wallet without the rate still works.
  useEffect(() => {
    if (!profile?.id) return;
    let cancelled = false;
    fetch('/api/tutor/wallet/commission', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!cancelled && j && typeof j.ratePercent === 'number') setCommission({ ratePercent: j.ratePercent, source: j.source });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [profile?.id]);

  const history = useMemo(() => wallet?.history ?? [], [wallet]);
  const b = wallet?.balances;
  const cur: Cur = wallet?.payout_currency === 'USD' ? 'USD' : 'TTD';
  const rate = wallet?.fx_rate ?? null;
  const u = wallet?.usd;

  const { paidThisMonth, refunded, lastRefund } = useMemo(() => {
    const start = monthStart();
    const paid: Row[] = [];
    const ref: Row[] = [];
    let last: Row | null = null;
    for (const r of history) {
      if (r.status === 'paid' && r.released_at && new Date(r.released_at).getTime() >= start) paid.push(r);
      if (r.status === 'reversed' && new Date(r.created_at).getTime() >= start) {
        ref.push(r);
        if (!last) last = r;
      }
    }
    return { paidThisMonth: rowParts(paid), refunded: ref.length ? rowParts(ref) : null, lastRefund: last };
  }, [history]);

  const nextPayout = partsView(
    balanceParts(b?.available_ttd ?? 0, u?.available_usd ?? 0, u?.available_ttd ?? 0, u?.available_awaiting_ttd ?? 0),
    cur,
    rate,
  );
  const pendingView = partsView(
    balanceParts(b?.pending_ttd ?? 0, u?.pending_usd ?? 0, u?.pending_ttd ?? 0, u?.pending_awaiting_ttd ?? 0),
    cur,
    rate,
  );
  const heldView = partsView(
    balanceParts(b?.held_ttd ?? 0, u?.held_usd ?? 0, u?.held_ttd ?? 0, u?.held_awaiting_ttd ?? 0),
    cur,
    rate,
  );
  const paidView = partsView(paidThisMonth, cur, rate);
  const refundedView = refunded ? partsView(refunded, cur, rate) : null;
  /** Secured-spot money is a TTD slice of pending with no frozen rate yet. */
  const inPayoutCurrency = (ttdAmount: number) => (cur === 'USD' ? approxUsd(ttdAmount, rate) : ttd(ttdAmount));

  const loading = profileLoading || !profile || (!wallet && !error) || account === undefined;
  const shown = showAll ? history : history.slice(0, 8);

  /* ---------- pieces ---------- */

  const accountLine = account ? (
    <>
      to {account.bank_name}
      {last4(account.payout_account_identifier) ? ` ····${last4(account.payout_account_identifier)}` : ''} ({cur})
    </>
  ) : null;

  const hero = (
    <Card tone="feature" eyebrow="Next payout" className="gap-ds-3">
      <p className="m-0 font-display text-[40px] font-extrabold leading-[44px] tabular-nums text-on-ink">
        {nextPayout.value}
      </p>
      {nextPayout.notes.map((n) => (
        <p key={n} className="m-0 font-body text-[13px] leading-[18px] text-on-ink-muted">
          {n}
        </p>
      ))}
      {cur === 'USD' ? (
        <p className="m-0 font-body text-[13px] leading-[18px] text-on-ink-muted">
          Families pay in TT$. Each payment is converted at the CBTT rate on the day the family paid, and that US$ amount is locked in.
        </p>
      ) : null}
      {account ? (
        <>
          <p className="m-0 font-body text-[14px] leading-[20px] text-on-ink-muted">
            Sent by bank transfer on the next payout cycle {accountLine}.
          </p>
          <div>
            <Button variant="outline" size="sm" onClick={() => setSheet(true)} className="lg:hidden">
              Edit payout account
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="m-0 font-body text-[14px] leading-[20px] text-on-ink-muted">
            No payout account yet. Add one to get paid.
          </p>
          <div>
            <Button variant="primary" size="md" onClick={() => setSheet(true)}>
              Add payout account
            </Button>
          </div>
        </>
      )}
    </Card>
  );

  const secured = wallet?.secured_held;
  const stats = (
    <div className="grid grid-cols-2 gap-ds-3 lg:grid-cols-3">
      <Stat label="Pending" value={pendingView.value} hint="Clears 7 days after each lesson">
        {pendingView.notes.map((n) => (
          <p key={n} className="m-0 text-[12px] leading-[16px] text-ink-muted">
            {n}
          </p>
        ))}
        {secured && secured.totalTtd > 0 ? (
          <p className="m-0 text-[12px] leading-[16px] text-ink-muted">
            {inPayoutCurrency(secured.totalTtd)} of it is from {secured.students} secured spot{secured.students === 1 ? '' : 's'}, released
            {secured.earliestRelease ? ` from ${day(`${secured.earliestRelease}T12:00:00Z`)}` : ' once the first month is taught'}.
          </p>
        ) : null}
        {(b?.held_ttd ?? 0) > 0 ? (
          <p className="m-0 text-[12px] font-extrabold leading-[16px] text-ink">
            {heldView.value}
            {heldView.notes.length ? ` (${heldView.notes.join('; ')})` : ''} under review by iTutor.
          </p>
        ) : null}
      </Stat>
      <Stat label="Paid this month" value={paidView.value} hint="After commission">
        {paidView.notes.map((n) => (
          <p key={n} className="m-0 text-[12px] leading-[16px] text-ink-muted">
            {n}
          </p>
        ))}
      </Stat>
      {commission ? (
        <Stat
          label="Your commission"
          value={`${Number.isInteger(commission.ratePercent) ? commission.ratePercent : commission.ratePercent.toFixed(2)}%`}
          hint={commission.ratePercent === 0 ? 'iTutor keeps nothing from your payments' : 'iTutor’s share of each payment'}
          // Two columns wide on a phone when nothing sits beside it (no
          // Refunded tile), so the row is not left with a hole.
          className={cn(!refundedView && 'col-span-2 lg:col-span-1')}
        >
          <p className="m-0 text-[13px] leading-[18px] text-ink-muted">
            Commission is the share of each payment iTutor keeps. Students you bring pay less than students iTutor finds for you. We’ll notify
            you if your rate changes.
          </p>
          <Link href="/tutor/commission" className="ds-link mt-ds-1 self-start text-[14px] font-extrabold text-brand-edge">
            More info about commission
          </Link>
        </Stat>
      ) : null}
      {refundedView ? (
        <Stat
          label="Refunded"
          value={refundedView.value}
          hint={lastRefund ? `${lastRefund.student_name ?? 'A student'} · ${day(lastRefund.created_at)}` : 'This month'}
        >
          {refundedView.notes.map((n) => (
            <p key={n} className="m-0 text-[12px] leading-[16px] text-ink-muted">
              {n}
            </p>
          ))}
        </Stat>
      ) : null}
    </div>
  );

  const debts = wallet?.pending_deductions ?? [];
  const debtCard =
    debts.length > 0 ? (
      <Card tone="alert" eyebrow="Owed to iTutor" title={`${ttd(b?.pending_deductions_ttd ?? 0)} comes off your next payout`}>
        <ul className="m-0 flex list-none flex-col gap-ds-2 p-0">
          {debts.map((d) => (
            <li key={d.id} className="flex items-baseline justify-between gap-ds-3 text-[14px]">
              <span className="min-w-0 text-ink">
                {DEBT_REASON[d.reason] ?? 'Adjustment'} <span className="text-ink-muted">· {day(d.created_at)}</span>
              </span>
              <span className="shrink-0 font-extrabold tabular-nums text-danger">−{ttd(Number(d.amount_ttd))}</span>
            </li>
          ))}
        </ul>
      </Card>
    ) : null;

  const empty = (
    <div className="flex flex-col items-center gap-ds-2 px-ds-4 py-ds-6 text-center">
      <p className="m-0 font-display text-[16px] font-extrabold text-ink">No payments yet</p>
      <p className="m-0 max-w-[320px] text-[13px] text-ink-muted">
        Payments from your students will show here once a family joins a class.
      </p>
    </div>
  );

  const phoneList = (
    <ul className="m-0 flex list-none flex-col p-0 lg:hidden">
      {shown.map((r) => {
        const st = STATUS[r.status] ?? STATUS.unknown;
        const fee = r.platform_fee_ttd;
        const pay = rowPayout(r, rate);
        return (
          <li key={r.ledger_id} className="flex items-center gap-ds-3 bw-b-hair border-line-soft py-ds-3 last:border-b-0">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-display text-[15px] font-extrabold text-ink">{r.student_name ?? 'Student'}</span>
              <span className="block text-[13px] leading-[18px] text-ink-muted [overflow-wrap:anywhere]">
                {[r.subject_name ?? (r.source_type === 'session' ? '1:1 lesson' : 'Class'), day(rowDate(r)), fee != null ? `after ${ttd(fee)} fee` : null]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <span className="flex shrink-0 flex-col items-end gap-[4px]">
              <span className="font-display text-[15px] font-extrabold tabular-nums text-ink" title={pay.pending ? RATE_PENDING_NOTE : undefined}>
                {pay.text}
              </span>
              {pay.pending ? <span className="text-[11px] leading-[14px] text-ink-muted">rate locks on payment day</span> : null}
              <Tag tone={st.tone}>{st.label}</Tag>
            </span>
          </li>
        );
      })}
    </ul>
  );

  const cell = 'bw-b-hair border-line-soft py-ds-3 pr-ds-3 align-middle';
  const table = (
    <table className="hidden w-full border-collapse text-left text-[14px] lg:table">
      <thead>
        <tr className="text-[12px] font-extrabold uppercase tracking-[0.04em] text-ink-muted">
          {['Date', 'Learner', 'Price', 'Discount', 'Fee', 'You receive', 'Status'].map((h) => (
            <th key={h} className="bw-b-hair border-line-soft py-ds-2 pr-ds-3 font-extrabold">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {shown.map((r) => {
          const st = STATUS[r.status] ?? STATUS.unknown;
          const list = r.list_price_ttd ?? r.charge_amount_ttd;
          const discount = r.list_price_ttd != null && r.charge_amount_ttd != null ? r.list_price_ttd - r.charge_amount_ttd : 0;
          const pay = rowPayout(r, rate);
          return (
            <tr key={r.ledger_id}>
              <td className={cn(cell, 'whitespace-nowrap text-ink-muted')}>{day(rowDate(r))}</td>
              <td className={cell}>
                <span className="font-extrabold text-ink">{r.student_name ?? 'Student'}</span>
                <span className="text-ink-muted"> · {r.subject_name ?? (r.source_type === 'session' ? '1:1 lesson' : 'Class')}</span>
              </td>
              <td className={cn(cell, 'tabular-nums')}>{list != null ? ttd(list) : '—'}</td>
              <td className={cn(cell, 'tabular-nums')}>{discount > 0 ? `−${ttd(discount)}` : '—'}</td>
              <td className={cn(cell, 'tabular-nums')}>{r.platform_fee_ttd != null ? ttd(r.platform_fee_ttd) : '—'}</td>
              <td className={cn(cell, 'font-extrabold tabular-nums text-ink')} title={pay.pending ? RATE_PENDING_NOTE : undefined}>
                {pay.text}
                {pay.pending ? <span className="block text-[11px] font-bold text-ink-muted">rate locks on payment day</span> : null}
              </td>
              <td className={cell}>
                <Tag tone={st.tone}>{st.label}</Tag>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  const payments = (
    <Card className="gap-ds-2">
      <h2 className="m-0 font-display text-[18px] font-extrabold text-ink">Payments</h2>
      {history.length === 0 ? (
        empty
      ) : (
        <>
          {phoneList}
          {table}
          {history.length > shown.length ? (
            <div>
              <Button variant="outline" size="sm" onClick={() => setShowAll(true)}>
                Show all {history.length}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Card>
  );

  const accountCard = (
    <Card eyebrow="Payout account" className="hidden gap-ds-3 lg:flex">
      {account ? (
        <>
          <div className="flex items-center gap-ds-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-ds-full bg-surface-sunken text-ink" aria-hidden>
              <Bank size={20} weight="bold" />
            </span>
            <span className="min-w-0">
              <span className="block truncate font-display text-[16px] font-extrabold text-ink">{account.bank_name}</span>
              <span className="block text-[13px] text-ink-muted">
                Ending {last4(account.payout_account_identifier) || '—'} · paid in {cur === 'USD' ? 'US$ (USD)' : 'TT$ (TTD)'}
              </span>
            </span>
          </div>
          {cur === 'USD' ? (
            <p className="m-0 text-[13px] leading-[18px] text-ink-muted">
              {rate ? `Today: ${formatCbttRate(rate)}. ` : 'No CBTT rate yet today. '}
              Each payment uses the rate on the day the family paid.
            </p>
          ) : null}
          <div>
            <Button variant="outline" size="sm" onClick={() => setSheet(true)}>
              Edit payout account
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="m-0 text-[14px] text-ink-muted">Add a bank account so iTutor can pay you.</p>
          <div>
            <Button variant="primary" size="sm" onClick={() => setSheet(true)}>
              Add payout account
            </Button>
          </div>
        </>
      )}
    </Card>
  );

  let body: ReactNode;
  if (loading) {
    body = (
      <div className="flex flex-col gap-ds-3" aria-busy>
        <div className="h-[180px] animate-pulse rounded-ds-card bg-surface-sunken" />
        <div className="h-[96px] animate-pulse rounded-ds-card bg-surface-sunken" />
        <div className="h-[240px] animate-pulse rounded-ds-card bg-surface-sunken" />
      </div>
    );
  } else if (error || !wallet) {
    body = (
      <Card title="Your wallet didn’t load" body="Check your connection and try again.">
        <div>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      </Card>
    );
  } else {
    body = (
      <div className="grid gap-ds-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <div className="flex min-w-0 flex-col gap-ds-4">
          {hero}
          {stats}
          {debtCard}
          {payments}
        </div>
        <div className="flex min-w-0 flex-col gap-ds-4">{accountCard}</div>
      </div>
    );
  }

  return (
    <TutorV2Shell width="wide" title="Wallet">
      <div className="flex flex-col gap-ds-4">
        <h1 className="ds-page-title">Wallet</h1>
        {body}
      </div>
      <PayoutAccountSheet
        open={sheet}
        account={account ?? null}
        fallbackName={profile?.full_name ?? ''}
        onClose={() => setSheet(false)}
        onSaved={(close) => {
          if (close) setSheet(false);
          void load();
        }}
      />
    </TutorV2Shell>
  );
}

function Stat({ label, value, hint, children, className }: { label: string; value: string; hint?: string; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-[4px] rounded-ds-card bw-hair border-border bg-surface-card p-ds-card', className)}>
      <span className="text-[12px] font-extrabold uppercase tracking-[0.04em] text-ink-muted">{label}</span>
      <span className="font-display text-[24px] font-extrabold leading-[28px] tabular-nums text-ink">{value}</span>
      {hint ? <span className="text-[12px] leading-[16px] text-ink-muted">{hint}</span> : null}
      {children}
    </div>
  );
}

const inputCls =
  'w-full rounded-ds-btn bw-hair border-border bg-surface-card px-ds-3 py-[10px] font-body text-[16px] text-ink placeholder:text-ink-muted focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink disabled:opacity-60';

const CURRENCY_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * m31 / m31b — the same fields and POST as PayoutSetupModal (bank, branch,
 * holder, account number, account type), plus the payout currency (migration
 * 260, POST /api/tutor/payout-currency). Each option names its currency; USD
 * shows today's CBTT rate. USD is offered only while USD_PAYOUTS_ENABLED is on
 * (a tutor already on USD still sees it, so they can switch back). Saving the
 * bank fields clears verified_at server-side, as before, so a currency-only
 * change does not re-post them.
 */
function PayoutAccountSheet({
  open,
  account,
  fallbackName,
  onClose,
  onSaved,
}: {
  open: boolean;
  account: Account | null;
  fallbackName: string;
  onClose: () => void;
  /** close=false: something saved but the sheet stays open to show an error. */
  onSaved: (close: boolean) => void;
}) {
  const fx = useTutorPayoutCurrency();
  const refreshFx = fx.refresh;
  const [name, setName] = useState('');
  const [number, setNumber] = useState('');
  const [bank, setBank] = useState('');
  const [branch, setBranch] = useState('');
  // "My bank isn't listed": the teacher types the bank and its branch or SWIFT code,
  // which is how a US dollar account at a bank outside the list gets set up.
  const [bankOther, setBankOther] = useState(false);
  // The address has its own page. `addr` is a draft typed there before the
  // account existed (sent with the bank details); otherwise the saved one shows.
  const [addrDraft, setAddrDraft] = useState<PayoutAddress | null>(null);
  const router = useRouter();
  const [type, setType] = useState<'chequing' | 'savings'>('chequing');
  const [currency, setCurrency] = useState<Cur>('TTD');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(account?.payout_name ?? fallbackName);
    setNumber(account?.payout_account_identifier ?? '');
    setBank(account?.bank_name ?? '');
    setBranch(account?.branch ?? '');
    setBankOther(!!account?.bank_name && !TT_BANKS[account.bank_name]);
    setType(account?.account_type === 'savings' ? 'savings' : 'chequing');
    setErr(null);
    // Back from the address page: put the other fields back as they were left.
    try {
      const sd = sessionStorage.getItem(PAYOUT_SHEET_DRAFT_KEY);
      if (sd) {
        const d = JSON.parse(sd) as Record<string, string> & { at?: number };
        // Kept until the sheet is saved or closed, because the account loads after
        // this runs and re-runs it; a stale one (left behind) is ignored.
        if (!d.at || Date.now() - d.at > 30 * 60 * 1000) throw new Error('stale');
        if (d.name) setName(d.name);
        if (d.number) setNumber(d.number);
        if (d.bank) {
          setBank(d.bank);
          setBankOther(!TT_BANKS[d.bank]);
        }
        if (d.branch) setBranch(d.branch);
        if (d.type === 'savings' || d.type === 'chequing') setType(d.type);
      }
      const ad = sessionStorage.getItem(ADDRESS_DRAFT_KEY);
      setAddrDraft(ad ? sanitizeAddress(JSON.parse(ad)) : null);
    } catch {
      setAddrDraft(null);
    }
    void refreshFx();
  }, [open, account, fallbackName, refreshFx]);

  // Follow the stored currency whenever it (re)loads.
  useEffect(() => {
    setCurrency(fx.currency);
  }, [fx.currency, open]);

  const branches = TT_BANKS[bank]?.branches ?? [];
  const savedAddr = account?.address_details ?? null;
  const addr = addrDraft ?? savedAddr;
  const addrText = addr ? formatAddress(addr) : account?.address ?? '';
  const hasAddr = addr ? addressComplete(addr) : !!addrText.trim();
  const ready = name.trim() && number.trim() && bank.trim() && branch.trim() && hasAddr;

  const clearDrafts = () => {
    try {
      sessionStorage.removeItem(PAYOUT_SHEET_DRAFT_KEY);
      sessionStorage.removeItem(ADDRESS_DRAFT_KEY);
    } catch {
      /* nothing to clear */
    }
  };
  const closeSheet = () => {
    clearDrafts();
    onClose();
  };

  const openAddressPage = () => {
    try {
      sessionStorage.setItem(PAYOUT_SHEET_DRAFT_KEY, JSON.stringify({ name, number, bank, branch, type, at: Date.now() }));
    } catch {
      /* private mode: the fields are retyped */
    }
    router.push('/tutor/payout-address');
  };

  const showCurrency = fx.loaded && (fx.enabled || fx.currency === 'USD');
  const lastChange = fx.changedAt ? Date.parse(fx.changedAt) : 0;
  const nextChangeAt = lastChange && Date.now() - lastChange < CURRENCY_COOLDOWN_MS ? new Date(lastChange + CURRENCY_COOLDOWN_MS) : null;
  const currencyChanged = currency !== fx.currency;
  const bankChanged =
    !account ||
    name.trim() !== (account.payout_name ?? '') ||
    number.trim() !== (account.payout_account_identifier ?? '') ||
    bank !== (account.bank_name ?? '') ||
    branch !== (account.branch ?? '') ||
    !!addrDraft ||
    type !== (account.account_type === 'savings' ? 'savings' : 'chequing');

  const save = async () => {
    if (!ready || saving) return;
    setSaving(true);
    setErr(null);
    let bankSaved = false;
    try {
      if (bankChanged) {
        const res = await fetch('/api/tutor/payout-account', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            payout_name: name.trim(),
            payout_account_identifier: number.trim(),
            bank_name: bank.trim(),
            branch: branch.trim(),
            ...(addrDraft ? { address_details: addrDraft } : {}),
            account_type: type,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'That did not save. Try again.');
        bankSaved = true;
        if (addrDraft) {
          try {
            sessionStorage.removeItem(ADDRESS_DRAFT_KEY);
          } catch {
            /* nothing to clear */
          }
          setAddrDraft(null);
        }
      }
      if (currencyChanged) {
        const res = await fetch('/api/tutor/payout-currency', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ currency }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = json.error || 'Your payout currency did not change. Try again.';
          throw new Error(bankSaved ? `Your bank details were saved, but the currency did not change: ${msg}` : msg);
        }
        await fx.refresh();
      }
      clearDrafts();
      onSaved(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That did not save. Try again.');
      if (bankSaved) onSaved(false);
    } finally {
      setSaving(false);
    }
  };

  const usdUnavailable = !fx.rate && fx.currency !== 'USD';
  const currencyOptions: { id: Cur; title: string; body: string; disabled: boolean }[] = [
    {
      id: 'TTD',
      title: 'TT$ · Trinidad and Tobago dollars',
      body: 'Paid in TTD, the same amount families pay minus fees. No conversion.',
      disabled: false,
    },
    {
      id: 'USD',
      title: 'US$ · US dollars',
      body: fx.rate
        ? `Converted at the CBTT selling rate. Today: ${formatCbttRate(fx.rate)}. Each payment is locked at the rate on the day the family paid.`
        : 'No CBTT exchange rate is available yet, so USD can’t be chosen right now. Try again later.',
      disabled: usdUnavailable || (!fx.enabled && fx.currency !== 'USD'),
    },
  ];

  return (
    <Sheet
      open={open}
      onClose={closeSheet}
      title="Payout account"
      footer={
        <Button variant="primary" size="lg" block disabled={!ready || saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      }
    >
      <div className="flex flex-col gap-ds-4">
        <p className="m-0 text-[14px] leading-[20px] text-ink-muted">
          {showCurrency
            ? 'Where we send your payouts, and the currency we pay them in. Payouts are sent by bank transfer.'
            : 'Where we send your payouts. Payouts are paid in TT$ (TTD) by bank transfer.'}
        </p>
        {showCurrency ? (
          <div className="flex flex-col gap-ds-2" role="radiogroup" aria-label="Payout currency">
            <span className="text-[14px] font-extrabold text-ink">Paid in</span>
            {currencyOptions.map((o) => {
              const on = currency === o.id;
              const locked = !!nextChangeAt && o.id !== fx.currency;
              const disabled = o.disabled || locked || saving;
              return (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={disabled}
                  onClick={() => setCurrency(o.id)}
                  className={cn(
                    'ds-press flex w-full cursor-pointer flex-col gap-[2px] rounded-ds-btn bw-hair px-ds-3 py-ds-3 text-left font-body disabled:cursor-not-allowed disabled:opacity-60',
                    on ? 'border-ink bg-surface-sunken' : 'border-border bg-surface-card'
                  )}
                >
                  <span className="flex items-center justify-between gap-ds-2">
                    <span className="text-[15px] font-extrabold text-ink">{o.title}</span>
                    <Tag tone={on ? 'dark' : 'outline'}>{o.id}</Tag>
                  </span>
                  <span className="text-[13px] leading-[18px] text-ink-muted">{o.body}</span>
                </button>
              );
            })}
            {nextChangeAt ? (
              <p className="m-0 text-[13px] leading-[18px] text-ink-muted">
                You can change your payout currency once every 7 days. Next change from{' '}
                {nextChangeAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: TZ })}.
              </p>
            ) : null}
            {currency === 'USD' ? (
              <p className="m-0 text-[13px] leading-[18px] text-ink-muted">
                Families still pay in TT$. Make sure this account can receive US dollar transfers. A change applies to new
                earnings only; money already earned is paid in the currency it was earned in.
              </p>
            ) : currencyChanged ? (
              <p className="m-0 text-[13px] leading-[18px] text-ink-muted">
                New earnings will be paid in TT$. US$ already earned is still paid in US$.
              </p>
            ) : null}
          </div>
        ) : null}
        <label className="flex flex-col gap-ds-2">
          <span className="text-[14px] font-extrabold text-ink">Bank</span>
          <select
            value={bankOther ? BANK_OTHER : bank}
            onChange={(e) => {
              if (e.target.value === BANK_OTHER) {
                setBankOther(true);
                setBank('');
              } else {
                setBankOther(false);
                setBank(e.target.value);
              }
              setBranch('');
            }}
            className={inputCls}
          >
            <option value="">Choose your bank</option>
            {Object.keys(TT_BANKS).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
            <option value={BANK_OTHER}>My bank is not listed</option>
          </select>
        </label>
        {bankOther ? (
          <>
            <label className="flex flex-col gap-ds-2">
              <span className="text-[14px] font-extrabold text-ink">Bank name</span>
              <input
                value={bank}
                onChange={(e) => setBank(e.target.value)}
                autoComplete="off"
                maxLength={120}
                placeholder="The full name of your bank"
                className={inputCls}
              />
            </label>
            <label className="flex flex-col gap-ds-2">
              <span className="text-[14px] font-extrabold text-ink">Branch or SWIFT code</span>
              <input
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                autoComplete="off"
                maxLength={120}
                placeholder="Branch name, or the bank's SWIFT code"
                className={inputCls}
              />
              <span className="text-[13px] leading-[18px] text-ink-muted">
                For a US dollar account, use the SWIFT code your bank gives for incoming transfers.
              </span>
            </label>
          </>
        ) : (
          <label className="flex flex-col gap-ds-2">
            <span className="text-[14px] font-extrabold text-ink">Branch</span>
            <select value={branch} onChange={(e) => setBranch(e.target.value)} disabled={!bank} className={inputCls}>
              <option value="">{bank ? 'Choose a branch' : 'Choose a bank first'}</option>
              {branches.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
              {branch && !branches.includes(branch) ? <option value={branch}>{branch}</option> : null}
            </select>
          </label>
        )}
        <label className="flex flex-col gap-ds-2">
          <span className="text-[14px] font-extrabold text-ink">Account holder</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            placeholder="As it appears on your bank statement"
            className={inputCls}
          />
        </label>
        <div className="flex flex-col gap-ds-2">
          <span className="text-[14px] font-extrabold text-ink">Address</span>
          <button
            type="button"
            onClick={openAddressPage}
            className="ds-press flex w-full cursor-pointer items-center justify-between gap-ds-3 rounded-ds-btn bw-hair border-border bg-surface-card px-ds-3 py-[10px] text-left font-body text-[16px]"
          >
            <span className={cn('min-w-0 flex-1 break-words', hasAddr ? 'text-ink' : 'text-ink-muted')}>
              {hasAddr ? addrText : 'Add your address'}
            </span>
            <span className="shrink-0 text-[14px] font-extrabold text-brand-edge">{hasAddr ? 'Edit' : 'Add'}</span>
          </button>
          <span className="text-[13px] leading-[18px] text-ink-muted">Your home address, as your bank has it.</span>
        </div>
        <label className="flex flex-col gap-ds-2">
          <span className="text-[14px] font-extrabold text-ink">Account number</span>
          <input
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            inputMode="numeric"
            autoComplete="off"
            className={cn(inputCls, 'tabular-nums')}
          />
        </label>
        <div className="flex flex-col gap-ds-2">
          <span className="text-[14px] font-extrabold text-ink">Account type</span>
          <Segmented
            label="Account type"
            options={[
              { id: 'chequing', label: 'Chequing' },
              { id: 'savings', label: 'Savings' },
            ]}
            value={type}
            onChange={setType}
          />
        </div>
        <p className="m-0 text-[13px] leading-[18px] text-ink-muted">
          Your payout account is separate from the optional Verified badge.
        </p>
        {err ? (
          <p role="alert" className="m-0 text-[13px] font-extrabold text-danger">
            {err}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
