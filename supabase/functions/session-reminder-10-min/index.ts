import { createClient } from 'npm:@supabase/supabase-js@2.89.0';
import { SESSION_REMINDER_10_MIN } from '../_shared/notificationTemplates.ts';
import { getFcmAccessToken, sendFcmMessage } from '../_shared/fcm.ts';
import { sendWebPush } from '../_shared/webPush.ts';

type SessionRow = {
  id: string;
  scheduled_start_at: string;
  student_id: string;
  tutor_id: string;
};

type PushTokenRow = {
  id: string;
  user_id: string;
  token: string;
  platform: string;
};

const MAX_SEND_CONCURRENCY = 20;

function isWebPushSubscriptionToken(token: string): boolean {
  try {
    const parsed = JSON.parse(token);
    return Boolean(
      parsed &&
      typeof parsed === 'object' &&
      typeof parsed.endpoint === 'string' &&
      parsed.endpoint.length > 0 &&
      parsed.keys &&
      typeof parsed.keys.p256dh === 'string' &&
      typeof parsed.keys.auth === 'string'
    );
  } catch {
    return false;
  }
}

/**
 * The project's secret keys, `default` first. They are not JWTs, so the
 * platform's sign-in check cannot read them: the function is deployed with
 * verify_jwt off and checks the caller itself.
 */
function secretKeys(): string[] {
  try {
    const all = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<string, string>;
    const { default: first, ...others } = all;
    return [first, ...Object.values(others)].filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Whether phone notifications can be sent, without sending one. Error text is
 * never passed on: a badly pasted key would appear inside it.
 */
async function checkPhones(serviceAccountJson: string): Promise<string> {
  if (!serviceAccountJson) return 'FCM_SERVICE_ACCOUNT_JSON is not set';
  try {
    const { accessToken, projectId } = await getFcmAccessToken(serviceAccountJson);
    const res = await fetch(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        // validate_only: Firebase checks the message and the permission, and sends nothing.
        body: JSON.stringify({
          validate_only: true,
          message: { topic: 'setup-check', notification: { title: 'check', body: 'check' } },
        }),
      }
    );
    return res.ok ? `ok (project ${projectId})` : `Firebase refused with status ${res.status}`;
  } catch {
    return 'FCM_SERVICE_ACCOUNT_JSON was not accepted';
  }
}

function env(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`Missing env: ${name}`);
  return v;
}

function iso(d: Date): string {
  return d.toISOString();
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

Deno.serve(async (req) => {
  const startedAt = Date.now();

  const keys = secretKeys();
  const given = req.headers.get('apikey') ?? '';
  if (!given || !keys.includes(given)) {
    return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }

  try {
    const SUPABASE_URL = env('SUPABASE_URL');
    // Phones and browsers are separate: one being unset must not silence the other.
    const FCM_SERVICE_ACCOUNT_JSON = Deno.env.get('FCM_SERVICE_ACCOUNT_JSON') ?? '';
    const VAPID_PUBLIC_KEY = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
    const VAPID_PRIVATE_KEY = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
    const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') ?? '';
    const webPushReady = Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY && VAPID_SUBJECT);

    const supabase = createClient(SUPABASE_URL, keys[0], {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const body = await req.json().catch(() => ({}));
    if (body?.check === true) {
      const { error } = await supabase.from('sessions').select('id').limit(1);
      return Response.json({
        ok: !error,
        database: error ? 'failed' : 'ok',
        phones: await checkPhones(FCM_SERVICE_ACCOUNT_JSON),
        browsers: webPushReady ? 'ok' : 'VAPID keys are not set',
      });
    }

    // Window 1: now + 9min .. now + 11min (normal 10-minute reminder)
    const now = new Date();
    const windowStart = new Date(now.getTime() + 9 * 60 * 1000);
    const windowEnd = new Date(now.getTime() + 11 * 60 * 1000);

    const { data: sessions, error: sessionsError } = await supabase
      .from('sessions')
      .select('id, scheduled_start_at, student_id, tutor_id')
      .eq('status', 'SCHEDULED')
      .gte('scheduled_start_at', iso(windowStart))
      .lte('scheduled_start_at', iso(windowEnd));

    if (sessionsError) throw sessionsError;

    const regularSessions = (sessions ?? []) as SessionRow[];
    let eligibleSessions: SessionRow[] = [];

    // Window 2: Catch sessions starting in <10 minutes that missed their notification
    // This handles cases where sessions were booked very close to start time
    const urgentWindowStart = now;
    const urgentWindowEnd = new Date(now.getTime() + 10 * 60 * 1000);

    const { data: urgentSessions, error: urgentError } = await supabase
      .from('sessions')
      .select('id, scheduled_start_at, student_id, tutor_id')
      .eq('status', 'SCHEDULED')
      .gt('scheduled_start_at', iso(urgentWindowStart))
      .lt('scheduled_start_at', iso(urgentWindowEnd));

    if (urgentError) throw urgentError;

    let urgentSessionRows = (urgentSessions ?? []) as SessionRow[];

    // Check which urgent sessions haven't been notified yet
    if (urgentSessionRows.length > 0) {
      const urgentSessionIds = urgentSessionRows.map(s => s.id);
      
      // Find sessions that already have notifications logged
      const { data: existingLogs, error: logCheckError } = await supabase
        .from('notifications_log')
        .select('session_id')
        .in('session_id', urgentSessionIds)
        .eq('type', SESSION_REMINDER_10_MIN.type);

      if (logCheckError) throw logCheckError;

      const notifiedSessionIds = new Set((existingLogs ?? []).map(l => l.session_id));

      // Add urgent sessions that haven't been notified to eligible sessions
      const unnotifiedUrgentSessions = urgentSessionRows.filter(
        s => !notifiedSessionIds.has(s.id)
      );

      // Merge with regular window sessions (remove duplicates by id)
      const sessionMap = new Map(regularSessions.map(s => [s.id, s]));
      for (const s of unnotifiedUrgentSessions) {
        sessionMap.set(s.id, s);
      }
      urgentSessionRows = unnotifiedUrgentSessions;
      eligibleSessions = Array.from(sessionMap.values());
    } else {
      eligibleSessions = regularSessions;
    }

    // Early exit if no sessions to process
    if (eligibleSessions.length === 0) {
      return Response.json({
        ok: true,
        processedSessions: 0,
        urgentSessions: 0,
        logged: 0,
        durationMs: Date.now() - startedAt,
      });
    }
    if (eligibleSessions.length === 0) {
      return Response.json({
        ok: true,
        processedSessions: 0,
        logged: 0,
        durationMs: Date.now() - startedAt,
      });
    }

    // Build candidate notification log entries (student + tutor)
    const logEntries = eligibleSessions.flatMap((s) => [
      { user_id: s.student_id, session_id: s.id, type: SESSION_REMINDER_10_MIN.type },
      { user_id: s.tutor_id, session_id: s.id, type: SESSION_REMINDER_10_MIN.type },
    ]);

    // Atomic idempotency claim: insert log entries, ignore duplicates.
    const { data: insertedLogs, error: logError } = await supabase
      .from('notifications_log')
      // upsert, not insert: insert ignores these options, so a second run failed
      // on the duplicate and took every other reminder in the batch with it.
      .upsert(logEntries, { onConflict: 'user_id,session_id,type', ignoreDuplicates: true })
      .select('user_id, session_id');

    if (logError) throw logError;

    const newLogs = (insertedLogs ?? []) as Array<{ user_id: string; session_id: string }>;
    if (newLogs.length === 0) {
      return Response.json({
        ok: true,
        processedSessions: eligibleSessions.length,
        logged: 0,
        durationMs: Date.now() - startedAt,
      });
    }

    const userIds = Array.from(new Set(newLogs.map((l) => l.user_id)));

    const { data: pushTokens, error: tokensError } = await supabase
      .from('push_tokens')
      .select('id, user_id, token, platform')
      .in('user_id', userIds);

    if (tokensError) throw tokensError;

    const tokens = (pushTokens ?? []) as PushTokenRow[];
    if (tokens.length === 0) {
      return Response.json({
        ok: true,
        processedSessions: eligibleSessions.length,
        logged: newLogs.length,
        tokens: 0,
        durationMs: Date.now() - startedAt,
      });
    }

    const tokensByUser = new Map<string, PushTokenRow[]>();
    for (const t of tokens) {
      const arr = tokensByUser.get(t.user_id) ?? [];
      arr.push(t);
      tokensByUser.set(t.user_id, arr);
    }

    const sessionById = new Map(eligibleSessions.map((s) => [s.id, s] as const));

    // Get FCM access token. Failure must NOT block Web Push sends. The error is
    // not logged: a badly pasted key would appear inside it.
    let fcmAuth: { accessToken: string; projectId: string } | null = null;
    if (FCM_SERVICE_ACCOUNT_JSON && tokens.some((t) => !isWebPushSubscriptionToken(t.token))) {
      try {
        fcmAuth = await getFcmAccessToken(FCM_SERVICE_ACCOUNT_JSON);
      } catch {
        console.error('[session-reminder] Firebase sign-in failed, phone sends will be skipped');
      }
    }

    // Fanout: for each (user, session) that was newly logged, notify all tokens for that user.
    const sends: Array<{
      tokenRow: PushTokenRow;
      userId: string;
      sessionId: string;
    }> = [];

    for (const l of newLogs) {
      const rows = tokensByUser.get(l.user_id);
      if (!rows || rows.length === 0) continue;
      for (const tokenRow of rows) {
        sends.push({ tokenRow, userId: l.user_id, sessionId: l.session_id });
      }
    }

    const attemptedTokenIds: string[] = [];
    const sendBatches = chunk(sends, MAX_SEND_CONCURRENCY);

    for (const batch of sendBatches) {
      await Promise.allSettled(
        batch.map(async ({ tokenRow, userId, sessionId }) => {
          attemptedTokenIds.push(tokenRow.id);
          try {
            const session = sessionById.get(sessionId);
            const deepLink =
              session && userId === session.student_id
                ? '/student/dashboard'
                : session && userId === session.tutor_id
                ? '/tutor/dashboard'
                : undefined;

            // Route by actual token format:
            // - JSON subscription object => legacy Web Push
            // - plain string token => FCM (web/android/ios)
            if (isWebPushSubscriptionToken(tokenRow.token)) {
              if (!webPushReady) return;
              const subscription = JSON.parse(tokenRow.token);
              await sendWebPush({
                subscription,
                title: SESSION_REMINDER_10_MIN.title,
                body: SESSION_REMINDER_10_MIN.body,
                data: {
                  session_id: sessionId,
                  ...(deepLink ? { deep_link: deepLink } : {}),
                },
                vapidPublicKey: VAPID_PUBLIC_KEY,
                vapidPrivateKey: VAPID_PRIVATE_KEY,
                vapidSubject: VAPID_SUBJECT
              });
            } else {
              if (!fcmAuth) return;
              await sendFcmMessage({
                accessToken: fcmAuth.accessToken,
                projectId: fcmAuth.projectId,
                token: tokenRow.token,
                title: SESSION_REMINDER_10_MIN.title,
                body: SESSION_REMINDER_10_MIN.body,
                data: {
                  session_id: sessionId,
                  ...(deepLink ? { deep_link: deepLink } : {}),
                },
              });
            }
          } catch {
            // Fail silently per requirements.
          }
        })
      );
    }

    // Best-effort: touch last_used_at for attempted tokens
    if (attemptedTokenIds.length > 0) {
      const nowIso = iso(new Date());
      await supabase.from('push_tokens').update({ last_used_at: nowIso }).in('id', attemptedTokenIds);
    }

    return Response.json({
      ok: true,
      processedSessions: eligibleSessions.length,
      urgentSessions: urgentSessionRows?.length ?? 0,
      logged: newLogs.length,
      tokens: tokens.length,
      sendsAttempted: sends.length,
      durationMs: Date.now() - startedAt,
    });
  } catch (e) {
    // Fail fast; cron will rerun. Idempotency prevents duplicates. A 500, so
    // that a broken run shows as one in the logs.
    const message = (e as { message?: string })?.message ?? 'unknown_error';
    console.error('[session-reminder]', message);
    return Response.json(
      { ok: false, error: message, durationMs: Date.now() - startedAt },
      { status: 500 }
    );
  }
});

