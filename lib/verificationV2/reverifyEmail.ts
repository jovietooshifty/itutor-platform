/**
 * The email that goes with "please verify again".
 *
 * Sent through Customer.io only, never Resend: `provider: 'customerio'` overrides
 * EMAIL_PROVIDER for these messages. The recipient allowlist in sendEmail still
 * applies first, so a staging run mails nobody who is not on EMAIL_ALLOWLIST.
 *
 * Who gets it is decided by the caller: the teachers whose status changed on this run
 * (ReverifyReport.movedIds). A second run matches nobody already changed, so nobody is
 * emailed twice. The wording says what happened, that it is not a rejection, and what
 * to do; it promises no date, because there is no deadline yet.
 */

import { renderEmail } from '@/lib/email/design';
import { sendEmail } from '@/lib/services/emailService';
import type { Db } from '@/lib/verification/setStatus';

const VERIFY_URL = 'https://myitutor.com/tutor/verification-v2';

export interface ReverifyEmailReport {
  sent: number;
  /** Suppressed by the allowlist or without an address: not a failure. */
  skipped: number;
  failed: { tutorId: string; error: string }[];
}

export function buildReverifyEmail(firstName: string) {
  const name = firstName.trim() || 'there';
  return renderEmail({
    family: 'verification-outcome',
    subject: 'Please verify again on iTutor',
    preheader: 'This is not a rejection. It takes a few minutes.',
    eyebrow: 'Verification',
    heading: 'Please verify again',
    intro: `Hi ${name}, we have upgraded how teachers are verified on iTutor.`,
    blocks: [
      {
        kind: 'paragraph',
        text: 'This is not a rejection. Your iTutor Verified badge is hidden until you finish the new steps, and everything else on your account works as before.',
      },
      { kind: 'paragraph', text: 'It takes a few minutes. You can stop and pick up where you left off.' },
    ],
    cta: { label: 'Verify now', href: VERIFY_URL },
    showCtaUrl: true,
  });
}

/** Email each teacher once. Never throws: a failed send is counted and reported. */
export async function sendReverificationEmails(db: Db, tutorIds: string[]): Promise<ReverifyEmailReport> {
  const report: ReverifyEmailReport = { sent: 0, skipped: 0, failed: [] };
  if (tutorIds.length === 0) return report;

  const { data, error } = await db
    .from('profiles')
    .select('id, email, display_name, full_name, username')
    .in('id', tutorIds);
  if (error || !data) {
    report.failed.push({ tutorId: '*', error: 'Could not read the teachers to email' });
    return report;
  }

  for (const p of data as any[]) {
    if (!p.email) {
      report.skipped++;
      continue;
    }
    const seen = String(p.display_name || p.full_name || '').trim();
    const { subject, html, text } = buildReverifyEmail(seen.split(/\s+/)[0] ?? '');
    try {
      const res = await sendEmail({ to: p.email, subject, html, text, provider: 'customerio' });
      if (!res.success) report.failed.push({ tutorId: p.id, error: res.error ?? 'send failed' });
      else if (res.messageId === 'suppressed') report.skipped++;
      else report.sent++;
    } catch (e) {
      report.failed.push({ tutorId: p.id, error: e instanceof Error ? e.message : 'send failed' });
    }
  }
  return report;
}
