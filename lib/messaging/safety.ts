/**
 * Blocking and reporting in Messages (migration 304), shared by the API routes
 * and the screens.
 */

export const REPORT_REASONS = [
  { id: 'harassment', label: 'Bullying or harassment' },
  { id: 'spam', label: 'Spam' },
  { id: 'inappropriate', label: 'Inappropriate content' },
  { id: 'other', label: 'Something else' },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]['id'];

export const isReportReason = (v: unknown): v is ReportReason =>
  typeof v === 'string' && REPORT_REASONS.some((r) => r.id === v);

/** A table from migration 304 is missing: the migration has not been applied. */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === '42P01' || error.code === 'PGRST205' || /does not exist|could not find the table/i.test(error.message ?? '');
}

export const NOT_SWITCHED_ON = 'Blocking and reporting are not switched on yet. Please try again later.';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
