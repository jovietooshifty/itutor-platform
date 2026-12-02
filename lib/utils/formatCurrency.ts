/**
 * Format a TTD amount as "TT$150" (whole) or "TT$150.50" (decimal).
 * Returns "—" for null/undefined/NaN.
 */
export function fmtTTD(n: number | string | null | undefined): string {
  if (n == null) return '—';
  const num = Number(n);
  if (isNaN(num)) return '—';
  // Fractional amounts keep their thousands separator too: "TT$1,187.50",
  // not "TT$1187.50" (toFixed drops grouping).
  const formatted = num % 1 === 0
    ? num.toLocaleString('en-US')
    : num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `TT$${formatted}`;
}
