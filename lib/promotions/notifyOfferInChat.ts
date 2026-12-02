// Tell a student their teacher sent them a coupon in Messages (2 Dec 2026).
//
// In-app + email, through sendIfAllowed (notification preferences, send log).
// The link opens the chat, where the card has the Claim button. Scholarships
// have their own notice (notifyScholarship.ts), sent when one is created.
//
// The in-app row uses type 'class_invite': a coupon sent to one student is an
// invitation to the class at a price, and notifications_type_check already
// allows that type, so no migration is needed.
// Never throws: a notice must not undo the send.

import type { SupabaseClient } from '@supabase/supabase-js';
import { renderEmail } from '@/lib/email/design';
import { appUrl, notifyInApp, sendIfAllowed } from '@/lib/server/bookingRequestNotify';
import { durationPhrase, ttd } from '@/lib/promotions/pricing';

const TYPE = 'class_invite';
const EMAIL_TYPE = 'coupon_received';
const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const first = (name: string | null | undefined) => (name ?? 'there').split(' ')[0] || 'there';

export async function notifyCouponInChat(
  admin: SupabaseClient,
  p: {
    studentId: string;
    conversationId: string;
    groupId: string;
    className: string;
    tutorName: string;
    code: string;
    price: number;
    basePrice: number;
    durationMonths: number | null;
    oneTime: boolean;
    expiresAt: string | null;
  }
): Promise<'sent' | 'duplicate'> {
  try {
    // One notice per coupon per student a day: sending the card again should
    // not fill their inbox.
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const { data: recent } = await admin
      .from('notifications')
      .select('id')
      .eq('user_id', p.studentId)
      .eq('type', TYPE)
      .contains('metadata', { coupon: p.code })
      .gte('created_at', since)
      .limit(1);
    if (recent && recent.length > 0) return 'duplicate';

    const { data: person } = await admin
      .from('profiles')
      .select('email, full_name, display_name')
      .eq('id', p.studentId)
      .maybeSingle();
    const student = person as { email: string | null; full_name: string | null; display_name: string | null } | null;

    const link = `/student/messages/${p.conversationId}`;
    const per = p.oneTime ? '' : ' a month';
    const covers = p.oneTime ? '' : ` for ${durationPhrase(p.durationMonths)}`;
    const title = `${p.tutorName} sent you a coupon for ${p.className}`;
    const message = `${ttd(p.price)}${per}${covers} instead of ${ttd(p.basePrice)}. Claim it in your chat with ${first(p.tutorName)}.`;

    await notifyInApp(admin, {
      userId: p.studentId,
      type: TYPE,
      title,
      message,
      link,
      metadata: { groupId: p.groupId, coupon: p.code, conversationId: p.conversationId, kind: 'coupon' },
    });

    if (!student?.email) return 'sent';
    const { subject, html, text } = renderEmail({
      family: 'invitation',
      subject: title,
      heading: 'A coupon from your tutor',
      intro: `Hi ${first(student.display_name || student.full_name)},`,
      eyebrow: 'Coupon',
      blocks: [
        { kind: 'paragraph', text: escapeText(`${p.tutorName} sent you a coupon for ${p.className} in Messages.`) },
        {
          kind: 'details',
          rows: [
            { label: 'Class', value: escapeText(p.className), strong: true },
            { label: 'Your price', value: `${escapeText(ttd(p.price))}${per}` },
            ...(!p.oneTime ? [{ label: 'Covers', value: escapeText(durationPhrase(p.durationMonths)) }] : []),
            { label: 'Usual price', value: escapeText(ttd(p.basePrice)) },
            { label: 'Code', value: escapeText(p.code) },
            ...(p.expiresAt
              ? [
                  {
                    label: 'Use by',
                    value: new Date(p.expiresAt).toLocaleDateString('en-TT', {
                      day: 'numeric',
                      month: 'long',
                      timeZone: 'America/Port_of_Spain',
                    }),
                  },
                ]
              : []),
          ],
        },
        { kind: 'paragraph', text: 'Open the chat and tap Claim on the card. The price is applied for you.' },
      ],
      cta: { label: 'Claim in Messages', href: appUrl(link) },
    });
    await sendIfAllowed(admin, {
      userId: p.studentId,
      type: TYPE,
      to: student.email,
      subject,
      html,
      text,
      emailType: EMAIL_TYPE,
    });
    return 'sent';
  } catch (e) {
    console.error('[promotions] coupon-in-chat notice failed:', e);
    return 'sent';
  }
}
