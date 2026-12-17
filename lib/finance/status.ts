// Row colour coding for Finance (new). Pure — safe in client code.
//
//   red    overdue
//   amber  due within 7 days
//   blue   scheduled
//   green  done
//   grey   cancelled

export type Tone = 'red' | 'amber' | 'blue' | 'green' | 'grey';

export const TONE_LABEL: Record<Tone, string> = {
  red: 'Overdue',
  amber: 'Due within 7 days',
  blue: 'Scheduled',
  green: 'Done',
  grey: 'Cancelled',
};

const DAY = 24 * 60 * 60 * 1000;

function daysUntil(dateOrIso: string, now: number): number {
  const t = dateOrIso.length === 10 ? Date.parse(`${dateOrIso}T23:59:59-04:00`) : Date.parse(dateOrIso);
  return (t - now) / DAY;
}

/** A subscription: is its next charge overdue, close, or scheduled? */
export function subscriptionTone(
  s: { status: string; cancel_at_period_end: boolean; current_period_end: string | null },
  now: number = Date.now()
): { tone: Tone; label: string } {
  if (s.status === 'canceled') return { tone: 'grey', label: 'Cancelled' };
  if (s.status === 'past_due' || s.status === 'unpaid') return { tone: 'red', label: 'Payment overdue' };
  if (s.cancel_at_period_end) return { tone: 'grey', label: 'Cancels at period end' };
  if (s.current_period_end && daysUntil(s.current_period_end, now) <= 7) {
    return { tone: 'amber', label: 'Bills within 7 days' };
  }
  return { tone: 'blue', label: 'Active' };
}

/** A payment line owed to a tutor. */
export function paymentLineTone(
  l: { payout_status: string; due_date: string },
  now: number = Date.now()
): { tone: Tone; label: string } {
  if (l.payout_status === 'paid') return { tone: 'green', label: 'Paid out' };
  if (l.payout_status === 'cancelled') return { tone: 'grey', label: 'Cancelled' };
  if (l.payout_status === 'in_batch') return { tone: 'blue', label: 'In a payout batch' };
  const d = daysUntil(l.due_date, now);
  if (d < 0) return { tone: 'red', label: 'Overdue' };
  if (d <= 7) return { tone: 'amber', label: 'Due within 7 days' };
  return { tone: 'blue', label: 'Scheduled' };
}
