import { NextRequest, NextResponse } from 'next/server';
import { getServerClient } from '@/lib/supabase/server';
import { APPLE_APP_CLIENT_ID } from '@/lib/auth/appleClientIds';
import { exchangeAppleCode, storeAppleToken } from '@/lib/auth/appleTokens';

export const dynamic = 'force-dynamic';

// POST /api/auth/apple/token  { authorizationCode }
// Sent by the iPhone app after the Apple sheet, so the token can be revoked later.
export async function POST(req: NextRequest) {
  const supabase = await getServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const identity = user.identities?.find((i) => i.provider === 'apple');
  const { authorizationCode } = await req.json().catch(() => ({}));
  if (!identity || typeof authorizationCode !== 'string' || !authorizationCode) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }

  try {
    const { refreshToken, sub } = await exchangeAppleCode(authorizationCode, APPLE_APP_CLIENT_ID);
    // Only keep a token that belongs to the Apple ID on this account.
    if (!refreshToken || !sub || sub !== (identity.identity_data?.sub ?? identity.id)) {
      return NextResponse.json({ stored: false });
    }
    const stored = await storeAppleToken(user.id, APPLE_APP_CLIENT_ID, refreshToken);
    return NextResponse.json({ stored });
  } catch (e) {
    console.error('[POST /api/auth/apple/token]', e);
    return NextResponse.json({ stored: false });
  }
}
