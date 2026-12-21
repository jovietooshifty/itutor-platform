'use client';

/**
 * A class's billing, shown under the parent's read-only class view.
 *
 * Owner, 13 Dec 2026 (P7): the Payment detail page (Billing › a class, frame
 * 160:6853) is gone — tapping a class in Billing opens the class itself. What
 * only that page held moves here, unchanged in behaviour:
 *   - the price, and the state after a pause or a cancel (160:7546, 160:7607)
 *   - Next payment (never a past date: the API sends one only when it is in
 *     the future, and a state for the rest)
 *   - iTutor credits toward the next payment
 *   - this class's payment history
 *   - Pause or cancel, with its sheets (160:7285, 160:7367, 160:7457), against
 *     POST /api/parent/subscriptions/[enrolmentId]
 *
 * Found by class + child in /api/parent/billing. A free class, or one with no
 * live billing row, renders nothing.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { useProfile } from '@/lib/hooks/useProfile';
import { fmtTTD } from '@/lib/utils/formatCurrency';
import { Button, SummaryRow, Tag } from '@/components/ui';
import { Sheet } from './Sheet';
import { FormError } from './accountKit';
import { useParentTransactions } from './useParentTransactions';
import type { BillingSubscription } from './ParentBillingV2';
import RenewalCreditsControl from '@/components/credits/RenewalCreditsControl';

type Action = 'pause' | 'resume' | 'cancel' | 'restart';

const money = (n: number) => fmtTTD(Math.round(n));
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Port_of_Spain' });

export default function ParentClassBillingV2({ groupId, childId }: { groupId: string; childId: string }) {
  const { profile } = useProfile();
  const { txns, loading: txnsLoading } = useParentTransactions(profile?.id);
  const [sub, setSub] = useState<BillingSubscription | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [sheet, setSheet] = useState<null | 'choose' | 'pause' | 'cancel'>(null);
  const [choice, setChoice] = useState<'pause' | 'cancel'>('pause');
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/parent/billing', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      const json = await res.json();
      const rows = ((json.subscriptions ?? []) as BillingSubscription[]).filter(
        (s) => s.groupId === groupId && s.childId === childId
      );
      // The live row first; a cancelled one only when there is nothing newer,
      // so "Cancelled · no further charges" still shows after a cancel.
      const liveRow = rows.find((s) => !s.cancelled && s.status !== 'COMPLETED' && s.status !== 'CANCELLED');
      setSub(liveRow ?? rows.find((s) => s.cancelled) ?? null);
    } catch {
      setSub(null);
    } finally {
      setLoaded(true);
    }
  }, [groupId, childId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Opened from Billing with #billing: the section renders after its data, too
  // late for the browser's own jump to the anchor, so scroll once it exists.
  useEffect(() => {
    if (!loaded || !sub || typeof window === 'undefined' || window.location.hash !== '#billing') return;
    document.getElementById('billing')?.scrollIntoView({ block: 'start' });
  }, [loaded, sub]);

  const history = useMemo(() => (sub ? txns.filter((t) => t.enrollment_id === sub.id) : []), [txns, sub]);

  const act = async (action: Action) => {
    if (!sub) return false;
    setBusy(action);
    setError(null);
    try {
      const res = await fetch(`/api/parent/subscriptions/${encodeURIComponent(sub.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          json.error === 'already_cancelled'
            ? 'This class is already cancelled.'
            : 'That did not go through, and nothing has changed. Try again in a moment.'
        );
        return false;
      }
      setSheet(null);
      await load();
      return true;
    } finally {
      setBusy(null);
    }
  };

  if (!loaded) return <div className="h-[120px] animate-pulse rounded-ds-card bg-surface-sunken" aria-busy />;
  if (!sub) return null;

  const first = sub.childName.split(' ')[0] || 'Your child';
  const live = !sub.cancelled && !sub.cancelScheduled;
  const nextPayment =
    sub.cancelled || sub.cancelScheduled || sub.paused
      ? 'None'
      : sub.nextChargeState === 'overdue'
        ? 'Overdue'
        : sub.nextCharge
          ? `${sub.nextCharge} · automatic`
          : 'None';

  return (
    <section id="billing" aria-labelledby="class-billing-title" className="flex scroll-mt-[80px] flex-col gap-ds-3">
      <h2 id="class-billing-title" className="m-0 font-display text-[18px] font-extrabold text-ink">
        Billing
      </h2>

      <div className="flex flex-col gap-ds-2 rounded-ds-card bw-hair border-border bg-surface-card p-ds-card">
        <div className="flex items-baseline gap-ds-3">
          <span className="font-display text-[28px] font-extrabold leading-[32px] tabular-nums text-ink">
            {sub.amount > 0 ? money(sub.amount) : 'Free'}
          </span>
          {sub.amount > 0 ? <span className="font-body text-[14px] text-ink-muted">per month</span> : null}
        </div>
        <div className="flex flex-col gap-ds-2 bw-t-hair border-line-soft pt-ds-3">
          <SummaryRow label="Next payment" value={<span className={sub.nextChargeState === 'overdue' && live && !sub.paused ? 'text-danger' : undefined}>{nextPayment}</span>} />
          <SummaryRow label="For" value={sub.childName} />
        </div>
      </div>

      {/* State card: after pause / after cancel (frames 160:7546, 160:7607). */}
      {sub.cancelled ? (
        <div className="flex flex-col items-start gap-ds-2 rounded-ds-card bw-hair border-border bg-surface-card p-ds-card">
          <Tag tone="outline">Cancelled</Tag>
          <p className="m-0 font-body text-[14px] text-ink">No further charges.</p>
        </div>
      ) : sub.cancelScheduled ? (
        <div className="flex flex-col items-start gap-ds-2 rounded-ds-card bw-hair border-border bg-surface-card p-ds-card">
          <Tag tone="outline">Cancelled</Tag>
          <p className="m-0 font-body text-[14px] text-ink">
            No further charges.{sub.accessEnds ? ` ${first}’s access ends on ${sub.accessEnds}.` : ''}
          </p>
          <Button variant="outline" block="always" disabled={!!busy} onClick={() => void act('restart')}>
            {busy === 'restart' ? 'Keeping…' : 'Keep class'}
          </Button>
        </div>
      ) : sub.paused ? (
        <div className="flex flex-col items-start gap-ds-2 rounded-ds-card bw-hair border-border bg-surface-card p-ds-card">
          <Tag tone="warning">{sub.pausedByTutor ? 'Tutor break' : 'Paused'}</Tag>
          {sub.pausedByTutor ? (
            <p className="m-0 font-body text-[14px] text-ink">
              The tutor is on a break{sub.pauseEnds ? ` until ${sub.pauseEnds}` : ''}. The place is held and billing
              restarts on its own — nothing for you to do.
            </p>
          ) : (
            <>
              <p className="m-0 font-body text-[14px] text-ink">No charges while paused. Resume any time.</p>
              <Button block="always" disabled={!!busy} onClick={() => void act('resume')}>
                {busy === 'resume' ? 'Resuming…' : 'Resume class'}
              </Button>
            </>
          )}
        </div>
      ) : null}
      {error && !sheet ? <FormError>{error}</FormError> : null}

      {/* iTutor credits toward the next payment: only where the parent's card
          pays. Renders nothing without credits. */}
      {sub.parentPays && !sub.cancelled ? (
        <RenewalCreditsControl
          enrollmentId={sub.id}
          billingProvider={sub.billingProvider}
          status={sub.status}
          cancelling={sub.cancelScheduled}
          variant="ds"
        />
      ) : null}

      <h3 className="m-0 pt-ds-1 font-display text-[16px] font-extrabold text-ink">Payment history</h3>
      {txnsLoading && profile?.id ? (
        <div className="h-[72px] animate-pulse rounded-ds-card bg-surface-sunken" />
      ) : history.length === 0 ? (
        <p className="m-0 font-body text-[14px] text-ink-muted">No payments for this class yet.</p>
      ) : (
        <div className="flex flex-col rounded-ds-card bw-hair border-border bg-surface-card px-ds-card">
          {history.map((t, i) => {
            const paid = /^(paid|succeeded|completed)$/i.test(t.status);
            const failed = /fail/i.test(t.status);
            return (
              <div key={t.id} className={cn('flex items-center justify-between gap-ds-3 py-ds-3', i > 0 && 'bw-t-hair border-line-soft')}>
                <span className="font-body text-[14px] text-ink">
                  {shortDate(t.created_at)} ·{' '}
                  <span className={cn('font-extrabold', paid ? 'text-brand-dark' : failed ? 'text-danger' : 'text-ink-muted')}>
                    {paid ? 'Paid' : failed ? 'Failed' : t.status.charAt(0) + t.status.slice(1).toLowerCase()}
                  </span>
                </span>
                <span className="font-display text-[14px] font-extrabold tabular-nums text-ink">{money(t.amount_ttd)}</span>
              </div>
            );
          })}
        </div>
      )}

      {live && !sub.paused ? (
        <button
          type="button"
          onClick={() => {
            setError(null);
            setChoice('pause');
            setSheet('choose');
          }}
          className="min-h-[44px] self-center border-0 bg-transparent p-ds-2 font-display text-[16px] font-extrabold text-danger cursor-pointer focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink"
        >
          Pause or cancel
        </button>
      ) : null}

      {/* 160:7285 — Pause or cancel. Pause is listed first and pre-selected. */}
      <Sheet
        open={sheet === 'choose'}
        onClose={() => setSheet(null)}
        title={sub.className}
        footer={
          <>
            <Button variant="outline" size="lg" block onClick={() => setSheet(choice)}>
              Continue
            </Button>
            <button
              type="button"
              onClick={() => setSheet(null)}
              className="self-center border-0 bg-transparent p-ds-2 font-display text-[15px] font-extrabold text-brand-dark cursor-pointer"
            >
              Keep class as it is
            </button>
          </>
        }
      >
        <div role="radiogroup" aria-label="Pause or cancel" className="flex flex-col gap-ds-3">
          {(
            [
              { id: 'pause', title: 'Pause payments', body: 'No charge on the next date. The place is kept until you resume.' },
              {
                id: 'cancel',
                title: 'Cancel subscription',
                body: 'Stops all future payments. Access continues to the end of this paid month.',
              },
            ] as const
          ).map((o) => {
            const on = choice === o.id;
            return (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setChoice(o.id)}
                className={cn(
                  'flex items-start gap-ds-3 rounded-ds-card bg-surface-card p-ds-card text-left cursor-pointer',
                  on ? 'bw-bold border-ink' : 'bw-hair border-border'
                )}
              >
                <span
                  className={cn(
                    'mt-[1px] flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-ds-full bw-bold border-ink'
                  )}
                >
                  {on ? <span className="h-[10px] w-[10px] rounded-ds-full bg-brand" /> : null}
                </span>
                <span className="flex flex-col gap-[2px]">
                  <span className="font-display text-[15px] font-extrabold text-ink">{o.title}</span>
                  <span className="font-body text-[13px] text-ink-muted">{o.body}</span>
                </span>
              </button>
            );
          })}
        </div>
      </Sheet>

      {/* 160:7367 — Confirm pause. */}
      <Sheet
        open={sheet === 'pause'}
        onClose={() => (busy ? undefined : setSheet(null))}
        title={`Pause ${sub.className}?`}
        footer={
          <>
            <Button size="lg" block onClick={() => void act('pause')} disabled={!!busy}>
              {busy === 'pause' ? 'Pausing…' : 'Pause class'}
            </Button>
            <Button variant="outline" size="lg" block onClick={() => setSheet(null)} disabled={!!busy}>
              Keep class active
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-ds-2 rounded-ds-card bw-hair border-border bg-surface-sunken p-ds-card">
          <SummaryRow label="Pause starts" value="Today" />
          <SummaryRow label="Next charge" value="None · resumes on request" />
          <SummaryRow label={`${first}’s place`} value="Kept" />
          <SummaryRow label="Resume" value="Any time from this class page" />
        </div>
        {error ? <FormError>{error}</FormError> : null}
      </Sheet>

      {/* 160:7457 — Confirm cancel. */}
      <Sheet
        open={sheet === 'cancel'}
        onClose={() => (busy ? undefined : setSheet(null))}
        title={`Cancel ${sub.className}?`}
        footer={
          <>
            <Button variant="danger" size="lg" block onClick={() => void act('cancel')} disabled={!!busy}>
              {busy === 'cancel' ? 'Cancelling…' : 'Cancel subscription'}
            </Button>
            <Button variant="outline" size="lg" block onClick={() => setSheet(null)} disabled={!!busy}>
              Keep class
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-ds-2 rounded-ds-card bw-hair border-danger bg-danger-soft p-ds-card">
          <SummaryRow label="Takes effect" value={sub.nextCharge ?? 'End of this paid month'} />
          <SummaryRow label="Next charge" value="Won’t happen" />
          <SummaryRow label={`${first}’s access`} value={sub.nextCharge ? `Until ${sub.nextCharge}` : 'To the end of this month'} />
          <SummaryRow label="Refund" value="None for this month" />
        </div>
        {error ? <FormError>{error}</FormError> : null}
      </Sheet>
    </section>
  );
}
