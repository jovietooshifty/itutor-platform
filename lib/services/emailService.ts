// =====================================================
// CENTRALIZED EMAIL SERVICE
// =====================================================
// Handles all email sending logic with Resend integration

import { Resend } from 'resend';
import { getCustomerIoEmailConfig, sendViaCustomerIo } from '@/lib/email/providers/customerio';

/**
 * Which service actually sends.
 *
 * This exists because a provider can be taken away from you with no notice —
 * a suspension, an outage, a billing dispute — and every transactional email
 * on the platform stops at once. Swapping provider should be an environment
 * variable and a redeploy, not a code change under time pressure.
 *
 * Defaults to Resend, so an environment that says nothing behaves exactly as
 * it did before this switch existed.
 */
type EmailProvider = 'resend' | 'customerio';

/**
 * Whether EMAIL_PROVIDER names a provider explicitly.
 *
 * This is the difference between "this environment has no email set up" and
 * "this environment asked for a provider and the credential is missing". The
 * first is a quiet no-op by design. The second is a misconfiguration, and
 * reporting it as a successful send is how it goes unnoticed — see the note
 * on the unconfigured paths in sendEmail.
 */
function isProviderExplicit(): boolean {
  return Boolean(process.env.EMAIL_PROVIDER?.trim());
}

function getProvider(): EmailProvider {
  const raw = process.env.EMAIL_PROVIDER?.trim();
  if (!raw) return 'resend';

  // Punctuation and case are stripped before matching, so `customer.io`,
  // `Customer.IO` and `customer-io` all select Customer.io. This is not
  // tidiness: the product is written with a dot everywhere except in this
  // value, an exact-match check would read the dotted spelling as "not
  // Customer.io", and the fallback is the provider you are trying to move off.
  // Combined with sendEmail reporting success when a provider is unconfigured,
  // a single typo would mean silently sending nothing at all.
  const normalized = raw.toLowerCase().replace(/[^a-z]/g, '');
  if (normalized === 'customerio') return 'customerio';
  if (normalized === 'resend') return 'resend';

  // An unrecognised value is a misconfiguration, not a preference. Falling
  // through to the default silently is how an outage lasts a day longer than
  // it needed to, so it is said out loud on every send.
  console.error(
    `[EMAIL] Unrecognised EMAIL_PROVIDER "${raw}" — falling back to Resend. ` +
      `Valid values: "resend", "customerio".`
  );
  return 'resend';
}
import { checkRecipient, domainOf } from '@/lib/email/allowlist';

let resendClient: Resend | null = null;

function getResend(): Resend | null {
  const key = process.env.RESEND_API_KEY;
  if (!key) return null;
  if (!resendClient) resendClient = new Resend(key);
  return resendClient;
}

export interface SendEmailParams {
  to: string;
  subject: string;
  html: string;
  /**
   * The plain-text alternative, sent as multipart alongside the HTML.
   *
   * Worth passing whenever you have one. Some readers are configured for text
   * only and see an empty message without it, and a missing text part counts
   * against deliverability with every major filter. lib/email/design returns
   * one from the same description as the HTML, so for anything built with
   * renderEmail this is just `text` off the result.
   */
  text?: string;
  from?: string;
  /** Where a reply goes, when that is not the sender. */
  replyTo?: string;
  /**
   * Force a provider for this one message, whatever EMAIL_PROVIDER says. The
   * allowlist above still applies. Used where a message must go through
   * Customer.io and never Resend (the Welcome back launch email).
   */
  provider?: EmailProvider;
}

export interface EmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

/**
 * Recipient allowlist, enforced here and nowhere else in this file: every send goes
 * through sendEmail. The rule (lib/email/allowlist.ts) fails CLOSED outside production:
 * with EMAIL_ALLOWLIST unset or empty, nobody is mailed. In production an unset list
 * still means no filtering, so production behaviour is unchanged.
 *
 * Staging is a branch of production and carries real customer addresses, which is why
 * an unconfigured environment must send nothing. The `is_dev_account` column does not
 * help: no email path reads it.
 */

/**
 * Send an email through whichever provider EMAIL_PROVIDER selects.
 */
export async function sendEmail({
  to,
  subject,
  html,
  text,
  replyTo,
  provider,
  from = process.env.EMAIL_FROM ||
    process.env.RESEND_FROM_EMAIL ||
    'iTutor <hello@myitutor.com>',
}: SendEmailParams): Promise<EmailResult> {
  // The allowlist is checked FIRST, before any provider is consulted, because
  // it is the guard that makes a live-data environment safe to point at a real
  // sender. It used to sit behind the Resend no-key check, which was harmless
  // while a missing key meant nothing could send anyway. It is not harmless
  // now: Customer.io CREATES a person profile for every address it sends to,
  // so a send from staging does not just deliver a mail, it loads a real
  // customer into a marketing tool. Suppression has to happen before that.
  //
  // Reported as success: a suppressed send is a deliberate outcome, not a
  // failure for the caller to retry or surface.
  //
  // The rule is lib/email/allowlist.ts: fails CLOSED outside production when
  // EMAIL_ALLOWLIST is unset. Only the domain is logged.
  const decision = checkRecipient(to);
  if (!decision.allowed) {
    console.log(`[EMAIL SUPPRESSED — ${decision.reason}] domain=${domainOf(to)}`);
    return { success: true, messageId: 'suppressed' };
  }

  if ((provider ?? getProvider()) === 'customerio') {
    const config = getCustomerIoEmailConfig();
    // A FAILURE, not a quiet skip. Customer.io can only be reached by naming
    // it in EMAIL_PROVIDER, so arriving here means the environment asked for a
    // provider whose credential is absent. Reporting that as a successful send
    // is actively destructive: send-onboarding-emails advances a user's
    // onboarding_stage and writes a 'success' log on result.success, so a
    // no-op "success" consumes the stage and the email is never retried. That
    // happened on production on 2026-10-26 — three users lost a stage each in
    // the first cron run after the switch went live.
    if (!config) {
      console.error(`[EMAIL FAILED — no CUSTOMERIO_APP_API_KEY] to=${to} subject=${subject}`);
      return {
        success: false,
        error:
          'Customer.io was selected but CUSTOMERIO_APP_API_KEY is not set. ' +
          'Note that a Vercel team-level Shared variable only reaches a project ' +
          'that is in its project list.',
      };
    }
    return sendViaCustomerIo({ to, from, subject, html, text, replyTo }, config);
  }

  const resend = getResend();
  // No RESEND_API_KEY configured. Quiet no-op ONLY when nothing named a
  // provider — that is the long-standing "this environment has no email set
  // up" case, and callers rely on it. If EMAIL_PROVIDER explicitly says
  // resend, the missing key is a misconfiguration and must be reported as
  // one, for the same reason as the Customer.io path above.
  if (!resend) {
    if (isProviderExplicit()) {
      console.error(`[EMAIL FAILED — no RESEND_API_KEY] to=${to} subject=${subject}`);
      return {
        success: false,
        error: 'EMAIL_PROVIDER is resend but RESEND_API_KEY is not set.',
      };
    }
    console.log(`[EMAIL SKIPPED — no RESEND_API_KEY] to=${to} subject=${subject}`);
    return { success: true, messageId: 'disabled' };
  }
  try {
    // `text` is omitted rather than sent empty when the caller has none: Resend
    // treats a present-but-empty text part as a text part, which is worse for
    // the reader than having only HTML.
    const { data, error } = await resend.emails.send({
      from,
      to,
      subject,
      html,
      ...(text ? { text } : {}),
      ...(replyTo ? { replyTo } : {}),
    });
    if (error) return { success: false, error: (error as { message?: string }).message ?? 'Send failed' };
    return { success: true, messageId: data?.id };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : 'Send failed' };
  }
}

/**
 * The onboarding email for a user type and stage.
 *
 * THE DATABASE WINS, AND THE CODE IS THE FLOOR. `email_templates` holds what an
 * admin has edited in /admin/emails, so a row there is a deliberate override and
 * must not be second-guessed. But a MISSING row used to mean this returned null
 * and the caller sent nothing at all — a silently skipped onboarding email, with
 * one `console.error` as the only trace. lib/email-templates has a written,
 * designed version of every one of these, so falling back to it turns "no row"
 * from a dropped send into a correct send.
 *
 * A consequence worth knowing: restyling lib/email-templates changes what is
 * sent only where no database row exists. To push the code versions over stored
 * rows, run `node scripts/sync-onboarding-email-templates.js` — which is a
 * deliberate act, because it overwrites admin edits.
 *
 * Stages 0–4 are the sequence; anything else has no code fallback.
 */
export async function getEmailTemplate(
  userType: 'student' | 'tutor' | 'parent',
  stage: number
): Promise<{ subject: string; html: string; text?: string } | null> {
  try {
    const { createClient } = await import('@supabase/supabase-js');
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    const { data, error } = await supabase
      .from('email_templates')
      .select('subject, html_content')
      .eq('user_type', userType)
      .eq('stage', stage)
      .maybeSingle();

    if (!error && data) {
      return { subject: data.subject, html: data.html_content };
    }
    if (error) {
      // Not "no row" — maybeSingle() reports that as data: null. This is a real
      // read failure, and it is worth seeing even though the fallback covers it.
      console.error('[getEmailTemplate] read failed, using code template:', error.message);
    }
  } catch (error) {
    console.error('[getEmailTemplate] unexpected error, using code template:', error);
  }

  return codeTemplateFor(userType, stage);
}

/** The designed fallback from lib/email-templates. Null for a stage it has no email for. */
async function codeTemplateFor(
  userType: 'student' | 'tutor' | 'parent',
  stage: number
): Promise<{ subject: string; html: string; text?: string } | null> {
  if (stage < 0 || stage > 4) return null;
  try {
    // Imported lazily: this module is pulled into routes that never send an
    // onboarding email, and the templates are only needed on the fallback path.
    const { getEmailForStage, getCtaUrl } = await import('@/lib/email-templates');
    const ctaUrl = getCtaUrl(userType, stage as 0 | 1 | 2 | 3 | 4);
    // {{firstName}} rather than a name: every caller runs personalizeEmail over
    // the result, and this has to be substitutable the same way a stored row is.
    const template = getEmailForStage(userType, stage as 0 | 1 | 2 | 3 | 4, {
      firstName: '{{firstName}}',
      ctaUrl,
    });
    return { subject: template.subject, html: template.html, text: template.text };
  } catch (error) {
    console.error('[getEmailTemplate] code template unavailable:', error);
    return null;
  }
}

/**
 * Personalize email content by replacing placeholders
 */
export function personalizeEmail(
  content: string,
  user: {
    firstName?: string;
    fullName?: string;
    displayName?: string;
  }
): string {
  const firstName =
    user.displayName || user.firstName || user.fullName?.split(' ')[0] || 'there';

  return content.replace(/\{\{firstName\}\}/g, firstName);
}

/**
 * Log email send result to database.
 *
 * WRITES ONLY THE COLUMNS email_send_logs ACTUALLY HAS. This used to insert
 * `recipient_email` and `subject` (no such columns), omit `stage` (NOT NULL)
 * and send status 'failed' (the CHECK allows 'success' | 'error'). PostgREST
 * rejected every insert, the returned error was never read, and the table on
 * production held zero rows — so nobody could see how many times the
 * onboarding cron had re-sent the same email. `recipientEmail` and `subject`
 * stay in the signature for the existing callers but are not stored.
 */
export async function logEmailSend(params: {
  userId: string;
  emailType: string;
  recipientEmail?: string;
  subject?: string;
  status: 'success' | 'failed' | 'error';
  errorMessage?: string;
  /** Sequence step. Defaults to the `_stage_N` suffix of emailType, else 0. */
  stage?: number;
  /** Resend's id for the message, when there is one. */
  messageId?: string;
}) {
  try {
    const { createClient } = await import('@supabase/supabase-js');
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    const parsedStage = Number(/_stage_(\d+)$/.exec(params.emailType)?.[1]);
    const stage = params.stage ?? (Number.isFinite(parsedStage) ? parsedStage : 0);

    const { error } = await supabase.from('email_send_logs').insert({
      user_id: params.userId,
      stage,
      email_type: params.emailType,
      status: params.status === 'success' ? 'success' : 'error',
      error_message: params.errorMessage ?? null,
      resend_email_id: params.messageId ?? null,
    });
    if (error) {
      console.error('[logEmailSend] insert rejected:', error.message);
    }
  } catch (error) {
    console.error('Error logging email send:', error);
  }
}
