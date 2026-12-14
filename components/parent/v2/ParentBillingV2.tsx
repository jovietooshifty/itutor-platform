'use client';

/**
 * Parent Billing, new UI — Figma `160:4095` (payment failed) and `160:4257`
 * (all paid).
 *
 * DATA SOURCE CHANGED, AND THIS IS THE ONE THING TO REVIEW. The old
 * /parent/billing read the `notifications` table and rendered an enrolment
 * activity log. The frames are not an activity log: they are a monthly total,
 * a billing-period meter, one row per enrolment with its status, and two links
 * onward. None of that is in a notification row.
 *
 * So this reads `/api/parent/billing`, which already existed and already
 * returns exactly those fields (`subscriptions[]` with amount, status and
 * nextCharge, plus `transactions[]`), scoped to this parent's children by
 * `requireParentContext`. It is an existing query, not a new data path — but
 * it is a different existing query from the one this route used yesterday,
 * which is why it is called out here and in the PR rather than buried.
 *
 * THE METER IS DERIVED, NOT STORED. The frame shows a 28-segment bar and
 * "19 days left". The API gives a next-charge date and nothing else, so the
 * period is taken as the 30 days ending on it. If a pause moved the renewal the
 * API has already adjusted that date, so the bar follows the real charge.
 * When there is no next charge — everything cancelled or paused by a tutor —
 * the meter is not drawn at all rather than shown empty, because an empty bar
 * reads as "nothing paid" rather than "nothing due".
 *
 * 13 DEC 2026 (owner, P5–P7):
 * - The "Active" / "Tutor break" badges are gone. A filter (Active · On break ·
 *   All) chooses which rows show instead.
 * - The total says what it counts: classes that will be charged next (not on a
 *   break, not ending). Before, it left paused classes out of the amount but
 *   in the count, so "TT$244 across 4 classes" sat above cards adding to 249
 *   with a fifth card below.
 * - The next charge is never a past date. The API sends a date only when it is
 *   in the future, plus a state ('overdue' / 'none') for the rest.
 * - "[TEST] …" classes are dropped by the API.
 * - Tapping a row opens the class itself (the parent's read-only class view),
 *   which now carries the billing the old Payment detail page held: next
 *   payment, history, credits, and Pause or cancel. That page is gone.
 * - No two-letter subject tiles.
 */

import { useCallback, useEffect, useState } from 'react';
import { withRequest } from '@/components/parent/v2/attention';
import { useRouter } from 'next/navigation';
import {
  Button,
  Card,
  NavRow,
  QuestProgress,
  SectionHeader,
  Segmented,
  SummaryRow,
  Tag,
} from '@/components/ui';
import { fmtTTD } from '@/lib/utils/formatCurrency';
import { PaymentHistory } from './ParentTransactionsV2';

export type BillingSubscription = {
  id: string;
  /**
   * The CLASS id, not the enrolment id. /parent/classes/[groupId] is keyed
   * on the group.
   */
  groupId: string | null;
  childId: string;
  childName: string;
  className: string;
  tutorName: string | null;
  status: string;
  amount: number;
  cancelled: boolean;
  cancelScheduled: boolean;
  paused: boolean;
  pausedByTutor: boolean;
  pauseEnds: string | null;
  /** Formatted date of the next charge; only ever a FUTURE date. */
  nextCharge: string | null;
  nextChargeAt?: string | null;
  nextChargeState?: 'scheduled' | 'overdue' | 'none';
  accessEnds?: string | null;
  billingProvider?: string | null;
  parentPays?: boolean;
};

type AttentionItem = {
  kind: 'approval' | 'payment' | 'feedback';
  id: string;
  title: string;
  detail: string;
  href: string;
  actionLabel: string;
};

type Filter = 'active' | 'break' | 'all';

const PERIOD_DAYS = 30;

/** Whole days from now until `iso`; null when unknown, never negative. */
function daysUntil(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const when = Date.parse(iso);
  if (Number.isNaN(when)) return null;
  return Math.max(0, Math.ceil((when - Date.now()) / 86_400_000));
}

/** Still the family's class: not cancelled, not finished. */
export function isLiveSubscription(s: BillingSubscription): boolean {
  return !s.cancelled && s.status !== 'CANCELLED' && s.status !== 'COMPLETED';
}

/** Will be charged on its next date: live, not on a break, not ending. */
function isCharged(s: BillingSubscription): boolean {
  return isLiveSubscription(s) && !s.paused && !s.cancelScheduled;
}

/** One plain line under the row: what happens next, no badge. */
function rowDetail(s: BillingSubscription): { text: string; danger?: boolean } | null {
  if (s.paused) {
    return {
      text: s.pausedByTutor
        ? `Tutor break${s.pauseEnds ? ` until ${s.pauseEnds}` : ''} · no charge`
        : 'Paused by you · no charge',
    };
  }
  if (s.cancelScheduled) return { text: s.accessEnds ? `Ends ${s.accessEnds} · no further charge` : 'Ending · no further charge' };
  if (s.nextChargeState === 'overdue') return { text: 'Payment overdue', danger: true };
  if (s.nextCharge) return { text: `Next charge ${s.nextCharge}` };
  return null;
}

export default function ParentBillingV2() {
  const router = useRouter();
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('loading');
  const [subs, setSubs] = useState<BillingSubscription[]>([]);
  const [failed, setFailed] = useState<AttentionItem | null>(null);
  const [filter, setFilter] = useState<Filter>('active');

  const load = useCallback(async () => {
    setStatus('loading');
    try {
      const [billingRes, attentionRes] = await Promise.all([
        fetch('/api/parent/billing', { cache: 'no-store' }),
        fetch('/api/parent/attention', { cache: 'no-store' }),
      ]);
      if (!billingRes.ok) throw new Error('billing failed');
      const billing = await billingRes.json();
      setSubs(billing.subscriptions ?? []);

      // The failed-payment card is the same item Home shows. A failure to load
      // it hides the card but must not take the whole page down — the totals
      // below are still true and still worth showing.
      if (attentionRes.ok) {
        const attention = await attentionRes.json();
        const items: AttentionItem[] = attention.items ?? [];
        setFailed(items.find((i) => i.kind === 'payment') ?? null);
      }
      setStatus('ready');
    } catch {
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (status === 'loading') {
    return (
      <div className="flex flex-col gap-ds-card" aria-busy>
        <div className="h-[30px] w-1/3 animate-pulse rounded-ds-sm bg-surface-sunken" />
        <div className="h-[190px] animate-pulse rounded-ds-card bg-surface-sunken" />
        <div className="h-[80px] animate-pulse rounded-ds-card bg-surface-sunken" />
        <div className="h-[80px] animate-pulse rounded-ds-card bg-surface-sunken" />
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="flex flex-col gap-ds-card">
        <h1 className="ds-page-title">Billing</h1>
        <Card title="We could not load your billing" body="Nothing has been charged or changed. Try again in a moment.">
          <Button variant="primary" block onClick={() => void load()}>
            Try again
          </Button>
        </Card>
      </div>
    );
  }

  const live = subs.filter(isLiveSubscription);
  const charged = live.filter(isCharged);
  const onBreak = live.filter((s) => s.paused);
  const ending = live.filter((s) => !s.paused && s.cancelScheduled);
  const monthly = charged.reduce((sum, s) => sum + (Number(s.amount) || 0), 0);
  const childCount = new Set(live.map((s) => s.childId)).size;

  // The soonest FUTURE charge among the classes that will be charged.
  const upcoming = charged
    .filter((s) => s.nextChargeState !== 'overdue' && s.nextChargeAt)
    .sort((a, b) => Date.parse(a.nextChargeAt as string) - Date.parse(b.nextChargeAt as string))[0];
  const overdueCount = charged.filter((s) => s.nextChargeState === 'overdue').length;
  const left = daysUntil(upcoming?.nextChargeAt);
  const elapsed = left === null ? null : Math.max(0, Math.min(PERIOD_DAYS, PERIOD_DAYS - left));

  const notCounted = [
    onBreak.length ? `${onBreak.length} on a break` : null,
    ending.length ? `${ending.length} ending` : null,
  ].filter(Boolean);

  const shown = filter === 'active' ? live.filter((s) => !s.paused) : filter === 'break' ? onBreak : live;

  const totalCard =
    live.length === 0 ? (
      <Card title="No classes to bill" body="Once your child joins a class, what you pay and when appears here.">
        <Button variant="primary" block onClick={() => router.push('/parent/classes')}>
          Explore classes
        </Button>
      </Card>
    ) : (
      <Card tone="feature" eyebrow="Monthly total">
        <div className="font-display text-[36px] font-extrabold leading-[36px] tabular-nums text-on-ink">
          {fmtTTD(monthly)}
        </div>
        <div className="pb-ds-2 pt-[2px] text-[13px] leading-[18px] text-on-ink-muted">
          {charged.length === 0
            ? 'Nothing will be charged next month.'
            : `for ${charged.length} ${charged.length === 1 ? 'class' : 'classes'} charged monthly`}
          {notCounted.length ? ` · not included: ${notCounted.join(', ')}` : ''}
        </div>

        <div className="h-px w-full bg-ink-raised" />
        {upcoming && upcoming.nextCharge ? (
          <>
            <SummaryRow
              tone="ink"
              emphasis="label"
              label={`Next charge ${upcoming.nextCharge}`}
              value={left === null ? '' : left === 0 ? 'Today' : `${left} ${left === 1 ? 'day' : 'days'} left`}
              className="pb-[5px] pt-[13px]"
            />
            {elapsed !== null ? (
              <QuestProgress
                variant="meter"
                total={PERIOD_DAYS}
                done={elapsed}
                label={`${left} days until the next charge`}
                className="pt-[6px]"
              />
            ) : null}
          </>
        ) : (
          <SummaryRow
            tone="ink"
            emphasis="label"
            label="Next charge"
            value={overdueCount > 0 ? 'Overdue' : 'None'}
            className="pb-[5px] pt-[13px]"
          />
        )}
        {upcoming && overdueCount > 0 ? (
          <p className="m-0 pt-ds-2 text-[13px] font-extrabold text-on-ink">
            {overdueCount === 1 ? '1 payment is overdue.' : `${overdueCount} payments are overdue.`}
          </p>
        ) : null}
      </Card>
    );

  // Phone: one column. From lg up: what is billed, and the history of what was
  // paid, on the left; the total fixed in a side column. PROVISIONAL.
  return (
    <div className="flex flex-col gap-ds-card lg:gap-ds-5">
      <h1 className="ds-page-title">Billing</h1>

      <div className="flex flex-col gap-ds-card lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-ds-6">
        <aside className="flex flex-col gap-ds-card lg:sticky lg:top-[80px] lg:col-start-2 lg:row-start-1">
          {failed ? (
            <Card tone="alert" tag={<Tag tone="danger">Payment failed</Tag>} title={failed.title} body={failed.detail}>
              <Button variant="danger" block="always" onClick={() => router.push(withRequest(failed))}>
                {failed.actionLabel}
              </Button>
            </Card>
          ) : null}
          {totalCard}
          {/* NOT /help: that is the marketing site. /parent/help is the in-app
              help screen, opened at its billing questions. */}
          <NavRow title="Billing help" onClick={() => router.push('/parent/help/billing')} className="hidden lg:flex" />
        </aside>

        <div className="flex min-w-0 flex-col gap-ds-card lg:col-start-1 lg:row-start-1">
          {live.length > 0 ? (
            <>
              <h2 className="hidden font-display text-[18px] font-extrabold text-ink lg:block">What you pay for</h2>
              <Segmented<Filter>
                label="Show classes"
                value={filter}
                onChange={setFilter}
                options={[
                  { id: 'active', label: `Active (${live.length - onBreak.length})` },
                  { id: 'break', label: `On break (${onBreak.length})` },
                  { id: 'all', label: `All (${live.length})` },
                ]}
                className="[&_button]:min-h-[44px]"
              />
            </>
          ) : null}

          {live.length > 0 && shown.length === 0 ? (
            <p className="rounded-ds-card bw-hair border-border bg-surface-card p-ds-card font-body text-[14px] text-ink-muted">
              {filter === 'break' ? 'No classes are on a break.' : 'Every class is on a break right now.'}
            </p>
          ) : null}

          {shown.map((s) => {
            const detail = rowDetail(s);
            return (
              <NavRow
                key={s.id}
                title={s.className}
                meta={
                  <span className="flex flex-col">
                    <span className="tabular-nums text-ink">
                      {s.amount > 0 ? `${fmtTTD(s.amount)}/month` : 'Free'}
                      {childCount > 1 ? ` · ${s.childName.split(' ')[0]}` : ''}
                    </span>
                    {detail ? (
                      <span className={detail.danger ? 'font-extrabold text-danger' : 'text-ink-muted'}>{detail.text}</span>
                    ) : null}
                  </span>
                }
                // The class itself: the parent's read-only class view, which
                // holds this class's billing (next payment, history, pause or
                // cancel) under the class.
                onClick={() =>
                  router.push(s.groupId ? `/parent/classes/${s.groupId}?child=${encodeURIComponent(s.childId)}#billing` : '/parent/my-classes')
                }
              />
            );
          })}

          {/* On a phone the history is a row away; from lg up it is on the page. */}
          <NavRow title="Payment history and receipts" onClick={() => router.push('/parent/transactions')} className="lg:hidden" />
          <NavRow title="Billing help" onClick={() => router.push('/parent/help/billing')} className="lg:hidden" />

          <section className="hidden flex-col gap-ds-3 pt-ds-2 lg:flex">
            <SectionHeader title="Payment history" action="All receipts" onAction={() => router.push('/parent/transactions')} />
            <PaymentHistory limit={8} />
          </section>
        </div>
      </div>
    </div>
  );
}
