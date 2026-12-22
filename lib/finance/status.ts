// Row colour coding for Finance (new). Pure — safe in client code.
//
//   red    overdue or due today
//   amber  due within 7 days (or tutor on hold)
//   blue   due later / scheduled
//   green  done (paid, sent)
//   grey   cancelled

export type Tone = 'red' | 'amber' | 'blue' | 'green' | 'grey';

export const TONE_LABEL: Record<Tone, string> = {
  red: 'Overdue or due today',
  amber: 'Due within 7 days',
  blue: 'Due later',
  green: 'Paid / done',
  grey: 'Cancelled',
};

const DAY = 24 * 60 * 60 * 1000;

/** YYYY-MM-DD in Trinidad (UTC-4, no DST). */
function ttDate(ms: number): string {
  return new Date(ms - 4 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function plusDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** A subscription: is its next charge overdue, close, or scheduled? */
export function subscriptionTone(
  s: {
    status: string;
    cancel_at_period_end: boolean;
    current_period_end: string | null;
    /** The most recent paid invoice was refunded (in full or in part). */
    last_payment_refunded?: 'full' | 'part' | null;
  },
  now: number = Date.now()
): { tone: Tone; label: string } {
  if (s.last_payment_refunded === 'full') return { tone: 'red', label: 'Last payment refunded' };
  if (s.last_payment_refunded === 'part') return { tone: 'red', label: 'Last payment part refunded' };
  if (s.status === 'canceled') return { tone: 'grey', label: 'Cancelled' };
  if (s.status === 'past_due' || s.status === 'unpaid') return { tone: 'red', label: 'Payment overdue' };
  if (s.cancel_at_period_end) return { tone: 'grey', label: 'Cancels at period end' };
  if (s.current_period_end && (Date.parse(s.current_period_end) - now) / DAY <= 7) {
    return { tone: 'amber', label: 'Bills within 7 days' };
  }
  return { tone: 'blue', label: 'Active' };
}

/** A payment line owed to a tutor. */
export function paymentLineTone(
  l: {
    payout_status: string;
    due_date: string;
    currency?: string;
    owed_amount?: number | string | null;
    allocated_amount?: number | string;
    paid_amount?: number | string;
  },
  now: number = Date.now(),
  opts: { onHold?: boolean } = {}
): { tone: Tone; label: string } {
  if (l.payout_status === 'paid') return { tone: 'green', label: 'Paid' };
  if (l.payout_status === 'cancelled') return { tone: 'grey', label: 'Cancelled' };
  if (opts.onHold) return { tone: 'amber', label: 'On hold' };
  if ('owed_amount' in l && l.owed_amount == null) {
    return { tone: 'red', label: `${l.currency === 'USD' ? 'USD' : 'TTD'} amount missing` };
  }

  const today = ttDate(now);
  const tone: Tone = l.due_date <= today ? 'red' : l.due_date <= plusDays(today, 7) ? 'amber' : 'blue';

  if (l.payout_status === 'in_batch') return { tone, label: 'Payout prepared' };
  const paid = Number(l.paid_amount ?? 0);
  const allocated = Number(l.allocated_amount ?? 0);
  if (allocated > 0 || paid > 0) {
    const left = Number(l.owed_amount ?? 0) - allocated;
    return { tone, label: `Part paid · ${l.currency === 'USD' ? 'US$' : 'TT$'}${left.toFixed(2)} open` };
  }
  return {
    tone,
    label: l.due_date < today ? 'Overdue' : l.due_date === today ? 'Due today' : tone === 'amber' ? 'Due soon' : 'Open',
  };
}

/** A payout: Prepared amber, Sent green, Cancelled grey. */
export function payoutTone(status: string): { tone: Tone; label: string } {
  if (status === 'sent') return { tone: 'green', label: 'Sent' };
  if (status === 'cancelled') return { tone: 'grey', label: 'Cancelled' };
  return { tone: 'amber', label: 'Prepared' };
}

export function batchTone(status: string): { tone: Tone; label: string } {
  if (status === 'sent') return { tone: 'green', label: 'Sent' };
  if (status === 'cancelled') return { tone: 'grey', label: 'Cancelled' };
  if (status === 'partly_sent') return { tone: 'amber', label: 'Partly sent' };
  return { tone: 'amber', label: 'Prepared' };
}
