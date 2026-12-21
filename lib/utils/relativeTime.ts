/**
 * "just now", "5 minutes ago", "1 day ago", "3 weeks ago", "2 months ago",
 * "1 year ago". For review dates and other "when was this written" labels
 * (owner, 13 Dec 2026: student-facing reviews show relative time, not a date).
 *
 * A future timestamp (clock skew) reads "just now" rather than "in 2 minutes".
 */
export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const mins = Math.floor((now - t) / 60_000);
  if (mins < 1) return 'just now';
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'} ago`;
  if (mins < 60) return unit(mins, 'minute');
  const hours = Math.floor(mins / 60);
  if (hours < 24) return unit(hours, 'hour');
  const days = Math.floor(hours / 24);
  if (days < 7) return unit(days, 'day');
  if (days < 30) return unit(Math.floor(days / 7), 'week');
  if (days < 365) return unit(Math.max(1, Math.floor(days / 30)), 'month');
  return unit(Math.floor(days / 365), 'year');
}
