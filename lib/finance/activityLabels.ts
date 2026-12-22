// Human wording and type filters for the finance activity log. Pure.

import { formatMoney, formatTtd } from './money';

/** Payout amounts: step 4 entries carry amount + currency; older ones amount_ttd. */
const amt = (x: any) => (x?.amount != null ? formatMoney(x.amount, x.currency ?? 'TTD') : formatTtd(x?.amount_ttd));

export type ActivityType = 'payouts' | 'refunds' | 'subscriptions' | 'commission' | 'access' | 'sync';

export const ACTIVITY_TYPES: { key: ActivityType; label: string; prefixes: string[] }[] = [
  { key: 'payouts', label: 'Payouts', prefixes: ['payout.', 'batch.', 'hold.', 'wallet.', 'rules.', 'line.', 'mercury.', 'payment.', 'exception.'] },
  { key: 'refunds', label: 'Refunds', prefixes: ['refund.'] },
  { key: 'subscriptions', label: 'Subscriptions', prefixes: ['subscription.'] },
  { key: 'commission', label: 'Commission', prefixes: ['commission.'] },
  { key: 'access', label: 'Access', prefixes: ['finance.'] },
  { key: 'sync', label: 'Sync', prefixes: ['stripe.'] },
];

export function activityType(action: string): ActivityType | null {
  for (const t of ACTIVITY_TYPES) if (t.prefixes.some((p) => action.startsWith(p))) return t.key;
  return null;
}

export type ActivityRow = {
  action: string;
  before?: any;
  after?: any;
  note?: string | null;
  subject?: string | null; // tutor / student name resolved by the API
};

const pct = (n: unknown) => (n == null ? 'standard' : `${Number(n)}%`);

export function describeActivity(e: ActivityRow): string {
  const a = e.after ?? {};
  const b = e.before ?? {};
  const who = e.subject ? ` for ${e.subject}` : '';
  switch (e.action) {
    case 'finance.unlock':
      return 'Unlocked finance';
    case 'finance.unlock_failed':
      return 'Wrong finance password';
    case 'finance.lock':
      return 'Locked finance';
    case 'stripe.sync':
      return `Synced with Stripe: ${a.invoices?.created ?? 0} new paid invoice(s), ${a.subscriptions?.upserted ?? 0} subscription(s) updated`;
    case 'stripe.sync_failed':
      return `Stripe sync failed${e.note ? `: ${e.note}` : ''}`;
    case 'subscription.cancel':
      return a.mode === 'now' ? `Cancelled a subscription now${who}` : `Set a subscription to cancel at period end${who}`;
    case 'commission.standard_set':
      return `Standard commission ${pct(b.rate_percent)} → ${pct(a.rate_percent)} from ${a.effective_from}`;
    case 'commission.tutor_rate_set':
      return `Own rate${who}: ${pct(b.rate_percent)} → ${pct(a.rate_percent)} from ${a.effective_from}`;
    case 'commission.tutor_rate_cleared':
      return `Back to the standard rate${who} from ${a.effective_from}`;
    case 'commission.exempt_on':
      return `Made exempt from commission${who}`;
    case 'commission.exempt_off':
      return `No longer exempt from commission${who}`;
    case 'batch.create':
      return `Prepared a batch of ${a.payouts ?? '?'} payout(s), ${a.total != null ? formatMoney(a.total, a.currency ?? 'TTD') : formatTtd(a.total_ttd)}`;
    case 'payout.prepare':
      return `Prepared a payout of ${amt(a)}${who}`;
    case 'payout.one_off':
      return `Prepared a one-off payout of ${amt(a)}${who}${a.advance_created ? ` (advance ${formatMoney(a.advance_created, a.currency ?? 'TTD')})` : ''}`;
    case 'payout.part':
      return `Prepared a part payment of ${amt(a)}${who}`;
    case 'payout.recorded':
      return `Recorded ${amt(a)} paid elsewhere${who}`;
    case 'payout.mark_sent':
      return `Marked ${amt(a)} as sent${who}`;
    case 'payout.cancel':
      return `Cancelled a prepared payout of ${amt(b)}${who}`;
    case 'payout.csv_export':
      return `Downloaded the CSV of every payout (${a.payouts ?? 0})`;
    case 'refund.create':
      return `Refunded ${formatTtd(a.amount_ttd)}${who}${a.source === 'payout_cancel' ? ' (cancel by refunding)' : ''}`;
    case 'refund.stripe_dashboard':
      return `Refunded ${formatTtd(a.amount_ttd)} directly in Stripe${who} (tutor’s money not adjusted)`;
    case 'refund.status':
      return `Stripe refund status: ${b.status ?? '?'} → ${a.status}`;
    case 'refund.failed':
      return `Refund of ${formatTtd(a.amount_ttd)} failed${who}`;
    case 'hold.on':
      return `Put a hold on${who}`;
    case 'hold.release':
      return `Released the hold${who}`;
    case 'wallet.settings':
      return `Changed payout settings${who}`;
    case 'wallet.currency':
      return `Payout currency${who}: ${b.payout_currency ?? 'TTD'} → ${a.payout_currency}${a.open_lines_moved ? ` (${a.open_lines_moved} open line(s) moved)` : ''}`;
    case 'payment.manual':
      return `Recorded a student payment of ${formatMoney(a.amount, a.currency ?? 'TTD')} (${a.method ?? 'manual'})${who}`;
    case 'line.fix':
      return `Fixed a payment line${who}: ${a.what ?? ''}`;
    case 'line.write_off':
      return `Wrote off a payment line without a refund${who}`;
    case 'mercury.import':
      return `Imported ${a.new_count ?? 0} new Mercury transaction(s), ${a.matched ?? 0} matched`;
    case 'mercury.match':
      return `Matched a Mercury deposit by hand`;
    case 'mercury.unmatch':
      return `Unmatched a Mercury deposit`;
    case 'payment.csv_export':
      return `Downloaded the student payments CSV (${a.rows ?? 0} rows)`;
    case 'exception.dismiss':
      return `Closed an exception without a money change${e.note ? `: ${e.note}` : ''}`;
    case 'rules.update':
      return 'Changed the payout rules';
    default:
      return e.action;
  }
}
