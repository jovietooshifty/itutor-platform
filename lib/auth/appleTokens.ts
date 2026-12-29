// Server only. Keeps Apple's refresh token so it can be revoked when the account
// is deleted (App Store guideline 5.1.1(v)). Nothing here may block sign-in or
// deletion: every exported function logs its failure and carries on.
import crypto from 'crypto';
import { getServiceClient } from '@/lib/supabase/server';
import { decrypt, encrypt } from '@/lib/utils/encryption';

const APPLE = 'https://appleid.apple.com';
const TABLE = 'apple_refresh_tokens';
const TIMEOUT_MS = 5000;

function appleConfig() {
  const teamId = process.env.APPLE_TEAM_ID;
  const keyId = process.env.APPLE_KEY_ID;
  // Env editors often store the .p8 file with literal \n instead of newlines.
  const privateKey = process.env.APPLE_PRIVATE_KEY?.replace(/\\n/g, '\n');
  return teamId && keyId && privateKey ? { teamId, keyId, privateKey } : null;
}

/** The short-lived ES256 JWT Apple takes in place of a client secret. */
function clientSecret(clientId: string): string {
  const config = appleConfig();
  if (!config) throw new Error('APPLE_TEAM_ID, APPLE_KEY_ID or APPLE_PRIVATE_KEY is not set');

  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = `${part({ alg: 'ES256', kid: config.keyId })}.${part({
    iss: config.teamId,
    iat: now,
    exp: now + 300,
    aud: APPLE,
    sub: clientId,
  })}`;
  const signature = crypto.sign('sha256', Buffer.from(body), {
    key: config.privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${body}.${signature.toString('base64url')}`;
}

function post(path: string, clientId: string, fields: Record<string, string>) {
  return fetch(`${APPLE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret(clientId),
      ...fields,
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** Trades the code from the iPhone sheet for a refresh token and the Apple user id. */
export async function exchangeAppleCode(code: string, clientId: string) {
  const res = await post('/auth/token', clientId, { code, grant_type: 'authorization_code' });
  if (!res.ok) throw new Error(`Apple token exchange failed: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as { refresh_token?: string; id_token?: string };
  // The id_token came straight from Apple over TLS, so it is read, not verified.
  const claims = JSON.parse(
    Buffer.from(data.id_token?.split('.')[1] ?? '', 'base64url').toString() || '{}'
  ) as { sub?: string };
  return { refreshToken: data.refresh_token, sub: claims.sub };
}

export async function storeAppleToken(userId: string, clientId: string, refreshToken: string) {
  try {
    const { error } = await getServiceClient()
      .from(TABLE)
      .upsert(
        {
          user_id: userId,
          client_id: clientId,
          token_encrypted: encrypt(refreshToken),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,client_id' }
      );
    if (error) throw new Error(error.message);
    return true;
  } catch (e) {
    console.error('[apple] could not store the refresh token for', userId, e);
    return false;
  }
}

/** Call before the auth user is deleted: the stored rows go with it. */
export async function revokeAppleTokens(userId: string) {
  try {
    const { data, error } = await getServiceClient()
      .from(TABLE)
      .select('client_id, token_encrypted')
      .eq('user_id', userId);
    if (error) throw new Error(error.message);

    for (const row of data ?? []) {
      try {
        const res = await post('/auth/revoke', row.client_id, {
          token: decrypt(row.token_encrypted),
          token_type_hint: 'refresh_token',
        });
        if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      } catch (e) {
        console.error('[apple] revocation failed for', userId, row.client_id, e);
      }
    }
  } catch (e) {
    console.error('[apple] could not read tokens to revoke for', userId, e);
  }
}
