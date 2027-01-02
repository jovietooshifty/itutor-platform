import { REPORT_REASONS, type ReportReason } from '@/lib/messaging/safety';
import { sendEmail } from '@/lib/services/emailService';

/**
 * Emails the team when a report arrives, so it is looked at within 24 hours.
 *
 * The email says what kind of thing was reported and why, and nothing else. The
 * words and the people stay in the admin screen.
 */
export async function alertTeamOfReport({
  kind,
  reason,
  appUrl,
}: {
  kind: 'class post' | 'private message';
  reason: ReportReason;
  appUrl: string;
}): Promise<void> {
  const why = REPORT_REASONS.find((r) => r.id === reason)?.label ?? reason;
  const link = `${appUrl.replace(/\/$/, '')}/admin/message-reports`;
  const opening = `A ${kind} was reported. Reason: ${why}.`;
  const deadline = 'We tell people it will be reviewed within 24 hours.';

  try {
    const result = await sendEmail({
      to: process.env.REPORT_ALERT_EMAIL || 'support@myitutor.com',
      subject: `Report to review: ${kind}`,
      html: `<p>${opening}</p><p>${deadline}</p><p><a href="${link}">Open the reports</a></p>`,
      text: `${opening}\n${deadline}\n\n${link}`,
    });
    if (!result.success) console.error('[report alert] not sent:', result.error);
  } catch (err) {
    // The report is already saved; a mail fault must not tell the reporter it failed.
    console.error('[report alert] not sent:', err);
  }
}
