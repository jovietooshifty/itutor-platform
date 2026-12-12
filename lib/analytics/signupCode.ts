// A link code typed at signup ("Invite or referral code").
//
// The mobile app is a shell around the website. A /r/ link tapped in a phone
// browser sets its cookie in that browser, not in the app someone then
// installs, so app signups would arrive with no attribution. The spec's answer
// (Q4) is a code field at signup: the school lead or creator tells people
// their link ending, and the account is credited to it.
//
// Rules, because this is attribution the client can name:
//   * only an ACTIVE campaign_codes row counts — no free text lands in
//     first_touch, and a retired link credits nobody;
//   * a link the browser already followed wins: the code only fills a
//     first_touch that has no ref;
//   * utm_medium 'code' marks these, so a report can tell typed codes apart
//     from followed links.
//
// Never throws: a bad code must not fail a registration.

import type { SupabaseClient } from '@supabase/supabase-js';
import { LINK_CODE_PATTERN } from '@/lib/analytics/campaignLinks';

export function normaliseSignupCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toLowerCase().replace(/^.*\/r\//, '');
  return LINK_CODE_PATTERN.test(code) ? code : null;
}

export async function applySignupLinkCode(
  service: SupabaseClient,
  userId: string,
  raw: unknown
): Promise<'applied' | 'ignored'> {
  const code = normaliseSignupCode(raw);
  if (!code) return 'ignored';
  try {
    const { data: link } = await service
      .from('campaign_codes')
      .select('code, platform, kind, active')
      .eq('code', code)
      .maybeSingle();
    if (!link || link.active === false) return 'ignored';

    const { data: profile } = await service
      .from('profiles')
      .select('first_touch, last_touch, signup_ref')
      .eq('id', userId)
      .maybeSingle();
    if (!profile) return 'ignored';
    const firstTouch = (profile.first_touch ?? null) as Record<string, unknown> | null;
    if (firstTouch && typeof firstTouch.ref === 'string' && firstTouch.ref) return 'ignored';

    const touch = {
      ref: link.code,
      utm_source: link.platform ?? 'ref',
      utm_medium: 'code',
      path: '/signup',
      at: new Date().toISOString(),
    };
    const { error } = await service
      .from('profiles')
      .update({
        first_touch: touch,
        last_touch: profile.last_touch ?? touch,
        signup_ref: profile.signup_ref ?? link.code,
      })
      .eq('id', userId);
    if (error) {
      console.error('[signupCode] update failed:', error.message);
      return 'ignored';
    }
    return 'applied';
  } catch (err) {
    console.error('[signupCode] failed:', err);
    return 'ignored';
  }
}
