// Tell a student, and every parent linked to them, that their tutor gave them
// a scholarship. In-app always; email through sendIfAllowed (preferences,
// send log). Never throws — a notice must not undo the scholarship.
//
// The in-app row needs notifications_type_check to allow
// 'scholarship_granted' (migration 301); before that the insert is refused
// and logged by notifyInApp, and the emails still go.

import type { SupabaseClient } from '@supabase/supabase-js';
import { renderEmail } from '@/lib/email/design';
import { appUrl, notifyInApp, sendIfAllowed } from '@/lib/server/bookingRequestNotify';
import { durationPhrase, ttd } from '@/lib/promotions/pricing';

const TEMPLATE_SCHOLARSHIP_GRANTED = 'scholarship_granted';
const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const first = (name: string | null | undefined) => (name ?? 'there').split(' ')[0] || 'there';

export async function notifyScholarshipGranted(
  admin: SupabaseClient,
  params: {
    studentId: string;
    groupId: string;
    className: string;
    tutorName: string;
    price: number;
    basePrice: number;
    /** NULL = every payment. Ignored for a one-time class. */
    durationMonths: number | null;
    oneTime: boolean;
    /** Given from a chat: the student's notice opens it, to claim from the card. */
    conversationId?: string | null;
  }
): Promise<void> {
  try {
    const { data: links } = await admin
      .from('parent_child_links')
      .select('parent_id')
      .eq('child_id', params.studentId);
    const parentIds = ((links ?? []) as Array<{ parent_id: string }>).map((l) => l.parent_id);

    const { data: people } = await admin
      .from('profiles')
      .select('id, email, full_name, display_name')
      .in('id', [params.studentId, ...parentIds]);
    const byId = new Map(
      ((people ?? []) as Array<{ id: string; email: string | null; full_name: string | null; display_name: string | null }>).map(
        (p) => [p.id, p]
      )
    );
    const student = byId.get(params.studentId);
    const studentName = student?.display_name || student?.full_name || 'Your child';

    const free = params.price <= 0;
    const priceText = free ? 'free' : ttd(params.price);
    const covers = params.oneTime
      ? ''
      : free
        ? ''
        : ` for ${durationPhrase(params.durationMonths)}`;
    const per = params.oneTime ? '' : ' a month';

    const recipients: Array<{ id: string; isParent: boolean }> = [
      { id: params.studentId, isParent: false },
      ...parentIds.map((id) => ({ id, isParent: true })),
    ];

    for (const r of recipients) {
      const person = byId.get(r.id);
      const inChat = !r.isParent && Boolean(params.conversationId);
      const link = r.isParent
        ? `/parent/classes/${params.groupId}`
        : inChat
          ? `/student/messages/${params.conversationId}`
          : `/student/explore/${params.groupId}`;
      const title = r.isParent
        ? `${studentName} has a scholarship for ${params.className}`
        : `You have a scholarship for ${params.className}`;
      const message = free
        ? `${params.tutorName} made ${params.className} free${r.isParent ? ` for ${studentName}` : ' for you'}.`
        : `${params.tutorName} set ${r.isParent ? `${studentName}'s` : 'your'} price to ${priceText}${per}${covers} (normally ${ttd(params.basePrice)}).`;

      await notifyInApp(admin, {
        userId: r.id,
        type: 'scholarship_granted',
        title,
        message,
        link,
        metadata: { groupId: params.groupId, studentId: params.studentId, price: params.price },
      });

      if (!person?.email) continue;

      const { subject, html, text } = renderEmail({
        family: 'invitation',
        subject: title,
        heading: free ? 'A free place, from your tutor' : 'A special price, from your tutor',
        // Plain, as classRequestNotify passes it: the renderer escapes the intro.
        intro: `Hi ${first(person.display_name || person.full_name)},`,
        eyebrow: 'Scholarship',
        blocks: [
          { kind: 'paragraph', text: escapeText(message) },
          {
            kind: 'details',
            rows: [
              { label: 'Class', value: escapeText(params.className), strong: true },
              ...(r.isParent ? [{ label: 'Student', value: escapeText(studentName) }] : []),
              { label: 'Price', value: free ? 'Free' : `${escapeText(priceText)}${per}` },
              ...(!free && !params.oneTime ? [{ label: 'Covers', value: escapeText(durationPhrase(params.durationMonths)) }] : []),
              { label: 'Usual price', value: escapeText(ttd(params.basePrice)) },
            ],
          },
          {
            kind: 'paragraph',
            text: inChat
              ? 'Only you get this price. Open the chat and tap Claim on the card, and it is applied for you.'
              : 'Only this student gets this price. It is applied automatically when they join the class.',
          },
        ],
        cta: { label: inChat ? 'Claim in Messages' : 'See the class', href: appUrl(link) },
      });

      await sendIfAllowed(admin, {
        userId: r.id,
        type: 'scholarship_granted',
        childId: r.isParent ? params.studentId : null,
        to: person.email,
        subject,
        html,
        text,
        emailType: TEMPLATE_SCHOLARSHIP_GRANTED,
      });
    }
  } catch (e) {
    console.error('[promotions] scholarship notice failed:', e);
  }
}
