import { renderEmail } from '@/lib/email/design';
import { sendEmail } from '@/lib/services/emailService';

export interface RatingPromptPayload {
  recipientEmail: string;
  studentName: string;
  tutorName: string;
  subjectName: string;
  rateUrl: string;
}

export async function sendRatingPromptEmail(
  payload: RatingPromptPayload
): Promise<{ success: boolean; error?: string }> {
  const firstName = payload.studentName.trim().split(/\s+/)[0] || 'there';
  const subject_ = payload.subjectName ? `${payload.subjectName} ` : '';

  const { subject, html, text } = renderEmail({
    family: 'session-reminder',
    subject: `How was your session with ${payload.tutorName}?`,
    preheader: `Rate your ${subject_}session. It takes ten seconds.`,
    eyebrow: 'How did it go?',
    badge: '★',
    heading: `How was your session with ${payload.tutorName}?`,
    intro: `Hi ${firstName}, thanks for your ${subject_}session on iTutor.`,
    blocks: [
      {
        kind: 'paragraph',
        text: 'Tap a star rating and add a line if you like. Your feedback helps other students choose a tutor and helps your tutor improve.',
      },
    ],
    cta: { label: 'Rate my session', href: payload.rateUrl },
    showCtaUrl: true,
  });

  const result = await sendEmail({ to: payload.recipientEmail, subject, html, text });
  return { success: !!result.success, error: result.success ? undefined : String((result as any).error ?? 'send failed') };
}
