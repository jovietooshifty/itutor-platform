// Money helpers for Finance (new). Pure — safe in client and server code.

/** Rounds to cents, half away from zero, without floating-point drift. */
export function roundTtd(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const sign = n < 0 ? -1 : 1;
  // toPrecision clears binary noise first: 1.005 * 100 is 100.49999999999999.
  return (sign * Math.round(Number((Math.abs(n) * 100).toPrecision(12)))) / 100;
}

/** TT$1,234.50, or a dash for zero / missing. */
export function formatTtd(n: number | string | null | undefined): string {
  const v = typeof n === 'string' ? Number(n) : n;
  if (v == null || !Number.isFinite(v) || roundTtd(v) === 0) return '—';
  const abs = Math.abs(roundTtd(v)).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${v < 0 ? '-' : ''}TT$${abs}`;
}

/** 12.5% / 10%, or a dash for zero / missing. */
export function formatPercent(n: number | string | null | undefined): string {
  const v = typeof n === 'string' ? Number(n) : n;
  if (v == null || !Number.isFinite(v) || v === 0) return '—';
  return `${Number(v.toFixed(2))}%`;
}

/** A count, or a dash for zero. */
export function formatCount(n: number | null | undefined): string {
  if (!n) return '—';
  return n.toLocaleString('en-US');
}

/** 17 Dec 2026, or a dash. Shown in Trinidad time. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00-04:00` : iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'America/Port_of_Spain',
  });
}

/** 17 Dec 2026, 14:05 in Trinidad time, or a dash. */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Port_of_Spain',
  });
}

/** Tutor pay and commission for a class price at a rate. */
export function splitByRate(classPriceTtd: number, ratePercent: number) {
  const price = roundTtd(classPriceTtd);
  const commission = roundTtd((price * ratePercent) / 100);
  return { commission, tutorAmount: roundTtd(price - commission) };
}
