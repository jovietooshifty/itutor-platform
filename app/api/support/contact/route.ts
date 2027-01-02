// =====================================================
// SUPPORT CONTACT API
// =====================================================
// Emails a signed-in user's support request to support@myitutor.com and keeps a
// copy in support_requests.
//
// THE EMAIL IS WHAT MAKES THE REQUEST REAL. Nobody watches the table, so the
// form only reports success once the message has been handed to the provider.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { sendEmail } from '@/lib/services/emailService';
import { brandAssets, renderEmail } from '@/lib/email/design';

export const dynamic = 'force-dynamic';

const SUPPORT_EMAIL = brandAssets.supportEmail;
const MAX_ISSUE_LENGTH = 5000;
const MAX_PER_HOUR = 5;
const SEND_FAILED = `We couldn't send your message. Please email ${SUPPORT_EMAIL} instead.`;

const clean = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const refuse = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    // One line only: the name goes into the subject.
    const name = clean(body?.name).replace(/\s+/g, ' ').slice(0, 100);
    const email = clean(body?.email);
    const issue = clean(body?.issue);

    if (!name || !email || !issue) {
      return refuse('Name, email, and issue description are required', 400);
    }
    // This becomes the Reply-To, so it has to be one plain address.
    if (email.length > 254 || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email)) {
      return refuse('Enter a valid email address', 400);
    }
    if (issue.length > MAX_ISSUE_LENGTH) {
      return refuse(`Keep your message under ${MAX_ISSUE_LENGTH} characters`, 400);
    }

    const supabase = await getServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return refuse('Unauthorized', 401);

    // Who is writing comes from the session, never from the request body.
    const admin = getServiceClient();
    const accountEmail = user.email || email;
    const { data: profile } = await admin
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    const role = profile?.role || 'unknown';

    const anHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count } = await admin
      .from('support_requests')
      .select('id', { count: 'exact', head: true })
      .eq('email', accountEmail)
      .gte('created_at', anHourAgo);
    if ((count ?? 0) >= MAX_PER_HOUR) {
      return refuse(
        `You've sent several messages in the last hour. Please email ${SUPPORT_EMAIL} instead.`,
        429
      );
    }

    const { error: saveError } = await admin.from('support_requests').insert({
      email: accountEmail,
      request_type: 'other',
      message: `Name: ${name}\nReply to: ${email}\nRole: ${role}\nUser ID: ${user.id}\n\n${issue}`,
    });
    // Not fatal: the email below still reaches a person.
    if (saveError) console.error('[support] could not save the request:', saveError.message);

    const subject = `Support request from ${name}`;
    const { html, text } = renderEmail({
      family: 'service-announcement',
      subject,
      eyebrow: 'Contact support form',
      tone: 'neutral',
      heading: 'Support request',
      blocks: [
        {
          kind: 'details',
          rows: [
            { label: 'Name', value: name },
            { label: 'Reply to', value: email },
            ...(accountEmail !== email ? [{ label: 'Account email', value: accountEmail }] : []),
            { label: 'Role', value: role },
            { label: 'User ID', value: user.id },
          ],
        },
        { kind: 'paragraph', text: issue },
      ],
      footerNote: 'Reply to this email to answer them.',
    });

    const sent = await sendEmail({ to: SUPPORT_EMAIL, subject, html, text, replyTo: email });
    if (!sent.success) {
      console.error('[support] email failed:', sent.error);
      return refuse(SEND_FAILED, 502);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Support contact error:', error);
    return refuse(SEND_FAILED, 500);
  }
}
