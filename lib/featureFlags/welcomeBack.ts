/**
 * The Welcome back flow for existing users.
 *
 *   WELCOME_BACK_ENABLED=true     ON.
 *   unset or anything else        OFF, everywhere, production included.
 *
 * Default off, so merging the code changes nothing for anyone until someone
 * switches it on. Server side only, deliberately not NEXT_PUBLIC_: the browser
 * gate asks /api/welcome-back and the route answers, so the value is never in a
 * bundle and a stale bundle cannot bypass it. Read per request: changing it needs
 * no rebuild.
 */
export function isWelcomeBackEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.WELCOME_BACK_ENABLED ?? '').trim().toLowerCase() === 'true';
}
