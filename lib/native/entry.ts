/**
 * How the native app finds its own front door.
 *
 * The Capacitor shell loads the live site, whose `/` is the MARKETING landing
 * page. That page is for visitors in a browser; inside the app it is the wrong
 * first screen. The app opens on `/app` instead: the Figma "Sign up and Log in"
 * set (OB01 splash, OB02-OB04 intro, then the role picker), or the signed-in
 * home when there is already a session.
 *
 * Three layers, so no build of the app ever shows the landing page:
 *   1. capacitor.config.ts tags the WebView's user agent with NATIVE_UA_MARKER.
 *   2. middleware.ts sends `/` to NATIVE_HOME for any request carrying it, so
 *      there is no flash, and the logo / "back" / sign-out links that point at
 *      `/` all land in the app too.
 *   3. components/native/NativeHomeRedirect.tsx does the same on the client for
 *      builds shipped before the marker existed (the Play internal-test build).
 */

/** Appended to the WebView user agent by capacitor.config.ts. */
export const NATIVE_UA_MARKER = 'iTutorApp';

/** The app's front door. */
export const NATIVE_HOME = '/app';

/** The intro slides on request, where Back from log in and sign up goes. */
export const NATIVE_INTRO = `${NATIVE_HOME}?intro=1`;

/** sessionStorage: the front door has been passed since the app started. */
export const INTRO_SHOWN_KEY = 'itutor_app_intro_shown_v1';

/** Set once the intro slides (OB02-OB04) have been shown, so later launches go to log in. */
export const INTRO_SEEN_KEY = 'itutor_app_intro_seen_v1';

/** Set once the notification prompt (OB11) has been answered or dismissed. */
export const NOTIFY_ASKED_KEY = 'itutor_app_notify_asked_v1';

/** The teacher's answers to TO02/TO03, carried to the account form (TO04). */
export const TEACH_INTAKE_KEY = 'itutor_teach_intake_v1';
