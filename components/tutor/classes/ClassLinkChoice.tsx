'use client';

/**
 * How students get into a class's online sessions. Used in three places: step 2
 * of the scheduling pop-up (ScheduleSessionsModal), the strip at the top of the
 * Sessions tab, and Settings → Class link.
 *
 * A class has ONE link, in groups.meeting_link, and one of two modes
 * (groups.meeting_link_mode, migration 262):
 *
 *   generated  The tutor presses Generate link, and POST /api/groups/[id]/meeting-link
 *              { generate: true } creates a Google Meet meeting on
 *              their connected account. Every Join button opens that one link
 *              for 30 days. Then it expires — students' Join greys out — until
 *              the tutor generates a new one. Nothing else ever creates or
 *              replaces it, and nothing is created at scheduling time, which
 *              is why the schedule can be saved before Google Meet is connected.
 *   custom     The tutor's own room. Every Join button — the tutor's and every
 *              student's — opens it as-is, and nothing is ever generated.
 *              The link itself may still be missing (migration 263): the
 *              scheduling pop-up lets a tutor choose this and add the link
 *              later. Until they do, their Join answers 422 no_class_link and
 *              students see "Link not shared yet".
 *
 * A tutor's own link is theirs: iTutor never edits, replaces or expires it.
 *
 * Every write goes through PATCH /api/classes/[id]/settings, which honours
 * meeting_link only when meeting_link_mode is in the same body. That is what
 * stops the Settings form (or a stale tab) from clobbering a link it never
 * meant to touch, so saveClassLink below always sends the mode.
 *
 * The own-link option is hidden when the class row has no meeting_link_mode
 * key at all (an environment without migration 262): the server would answer
 * 409 link_mode_unavailable, and offering a choice that can only fail is worse
 * than not offering it.
 */

import { useEffect, useId, useState } from 'react';
import { AlertTriangle, Check, Copy, ExternalLink, Link as LinkIcon, Pencil, RefreshCw, Video } from 'lucide-react';
import { cn } from '@/lib/utils';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';
import { Button } from '@/components/ui';
import { supabase } from '@/lib/supabase/client';
import { normalizeClassLinkUrl, isClassLinkExpired, linkExpiresAt, liveClassLink } from '@/lib/utils/meetingLink';
import { inRotationWindow, isRotationDue, rotationWindowStart } from '@/lib/classes/linkRotation';
import { trinidadToday } from '@/lib/payments/secureSpot';
import type { MeetingLinkMode } from '@/lib/types/groups';

// ── Video provider connection ───────────────────────────────────────────────

export type VideoProvider = 'google_meet' | 'zoom';

export type VideoConnection = {
  /**
   * 'unknown' means "don't say anything": the viewer is not the class's tutor
   * (a superadmin acting as tutor), or the read failed. Nagging an admin to
   * connect THEIR Google account to someone else's class would be wrong, and
   * the server answers the question for real when Join is pressed.
   */
  status: 'loading' | 'connected' | 'not_connected' | 'unknown';
  provider: VideoProvider | null;
};

export function providerLabel(provider: VideoProvider | null | undefined): string {
  return provider === 'zoom' ? 'Zoom' : 'Google Meet';
}

/**
 * Is the class's tutor connected to Google Meet?
 *
 * Counts a connection as live on is_active + connection_status alone. The
 * video-setup page also treats a past token_expires_at as disconnected, but an
 * access token expiring is routine — the refresh token renews it on the next
 * Join — so using that rule here would tell most connected tutors they are not.
 *
 * getSession() rather than getUser(): this only decides which hint to show.
 * RLS on tutor_video_provider_connections is what actually limits the read.
 */
export function useVideoConnection(tutorId: string | null | undefined): VideoConnection {
  const [state, setState] = useState<VideoConnection>({ status: 'loading', provider: null });

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!tutorId) {
        if (alive) setState({ status: 'unknown', provider: null });
        return;
      }
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!alive) return;
        if (!session?.user || session.user.id !== tutorId) {
          setState({ status: 'unknown', provider: null });
          return;
        }
        const { data, error } = await supabase
          .from('tutor_video_provider_connections')
          .select('provider, is_active, connection_status')
          .eq('tutor_id', tutorId);
        if (!alive) return;
        if (error) {
          setState({ status: 'unknown', provider: null });
          return;
        }
        const rows = (data ?? []) as Array<{ provider: string | null; is_active: boolean | null; connection_status: string | null }>;
        // Google Meet only: Zoom isn't connected on iTutor, so a Zoom row never
        // counts as a way to generate class links.
        const live = rows.find((r) => r.provider === 'google_meet' && r.is_active === true && r.connection_status === 'connected');
        setState(
          live
            ? { status: 'connected', provider: 'google_meet' }
            : { status: 'not_connected', provider: 'google_meet' },
        );
      } catch {
        if (alive) setState({ status: 'unknown', provider: null });
      }
    })();
    return () => { alive = false; };
  }, [tutorId]);

  return state;
}

/**
 * Where "connect Google Meet" goes. The OAuth callback sends the tutor back to
 * `from` (validated server-side by safeReturnPath), so they land on this
 * class's Sessions tab rather than on the generic video-setup page.
 */
export function connectUrl(groupId: string): string {
  return `/api/auth/google/connect?from=${encodeURIComponent(`/tutor/classes/${groupId}?tab=sessions`)}`;
}

// ── Draft + save ────────────────────────────────────────────────────────────

/** What the tutor is editing. `input` is the raw text, normalised on save. */
export type ClassLinkDraft = { mode: MeetingLinkMode; input: string };

/**
 * A generated Meet link sitting in meeting_link is NOT the tutor's own link,
 * so it never pre-fills the own-link box — switching to custom with it would
 * pin a link that stops being reused after 30 days.
 */
export function draftFromClass(mode: MeetingLinkMode, url: string | null | undefined): ClassLinkDraft {
  return { mode, input: mode === 'custom' ? (url ?? '') : '' };
}

export type ResolvedClassLink =
  | { ok: true; mode: MeetingLinkMode; url: string }
  | { ok: false; error: string };

export function resolveClassLinkDraft(draft: ClassLinkDraft): ResolvedClassLink {
  if (draft.mode === 'generated') return { ok: true, mode: 'generated', url: '' };
  const r = normalizeClassLinkUrl(draft.input);
  return r.ok ? { ok: true, mode: 'custom', url: r.url } : { ok: false, error: r.error };
}

/**
 * Would saving `next` change anything? Generated → generated never does. A
 * null url ("add the link later") counts as no link, the same as ''.
 */
export function classLinkChanged(
  next: { mode: MeetingLinkMode; url: string | null },
  current: { mode: MeetingLinkMode; url: string },
): boolean {
  if (next.mode !== current.mode) return true;
  return next.mode === 'custom' && (next.url ?? '') !== current.url;
}

export type SaveClassLinkResult =
  /** setAt: groups.meeting_link_set_at as stored, null when unknown or no link. */
  | { ok: true; mode: MeetingLinkMode; url: string; setAt: string | null }
  | { ok: false; message: string };

/**
 * Save the class's link mode (and, for custom, the link). The server
 * normalises the link again and is the one that decides, so the result carries
 * the stored values back rather than echoing what was sent — switching custom →
 * generated clears the link, and a generated → generated save returns whatever
 * Meet link is already there.
 *
 * `url: null` with custom mode is "add the link later": it is sent as an
 * explicit meeting_link: null, which the route stores as custom-with-no-link.
 * Leaving the key out would instead keep whatever link is stored.
 */
export async function saveClassLink(
  groupId: string,
  next: { mode: MeetingLinkMode; url: string | null },
): Promise<SaveClassLinkResult> {
  try {
    const res = await fetch(`/api/classes/${groupId}/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        meeting_link_mode: next.mode,
        ...(next.mode === 'custom' ? { meeting_link: next.url } : {}),
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return {
        ok: false,
        // `error` is a machine code; the human sentence is in details or message.
        message: json?.details?.[0]?.message ?? json?.message ?? json?.error ?? `Save failed (${res.status})`,
      };
    }
    const row = json?.class ?? {};
    const mode: MeetingLinkMode =
      row.meeting_link_mode === 'custom' ? 'custom' : row.meeting_link_mode === 'generated' ? 'generated' : next.mode;
    // A row that carries meeting_link as null has no link — only a row with
    // no such key at all falls back to what was sent.
    const url: string =
      typeof row.meeting_link === 'string'
        ? row.meeting_link
        : 'meeting_link' in row || mode !== 'custom'
          ? ''
          : (next.url ?? '');
    // Absent on a database without migration 263, where the page doesn't show
    // the rotation reminder at all, so null is only ever read as "unknown".
    const setAt: string | null = typeof row.meeting_link_set_at === 'string' ? row.meeting_link_set_at : null;
    return { ok: true, mode, url, setAt };
  } catch {
    return { ok: false, message: 'Network error. Check your connection and try again.' };
  }
}

/** "zoom.us/j/123" — the link without its scheme, for display only. */
export function displayLink(url: string): string {
  return url.replace(/^https:\/\//i, '');
}

/**
 * Said wherever a class uses the tutor's own link, with or without one saved:
 * the editor, the Sessions strip and the Settings card. One string so the
 * three can't drift apart.
 */
const OWN_LINK_NOTE =
  "iTutor never changes or expires your own link. We recommend swapping it for a new one each month, so students who have left the class can't keep joining.";

/** "5 Jan" (with the year when it isn't this year). */
export function formatLinkDate(d: Date): string {
  return d.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
  });
}

export type GenerateClassLinkResult =
  | { ok: true; url: string; generatedAt: string | null; expiresAt: string | null }
  | { ok: false; message: string; reconnectUrl?: string };

/**
 * The tutor's Generate link. The ONLY call that makes a new generated link:
 * POST /meeting-link without { generate: true } never creates one. Returns
 * the current link unchanged if it is still inside its 30 days.
 */
export async function generateClassLink(groupId: string): Promise<GenerateClassLinkResult> {
  try {
    const res = await fetch(`/api/groups/${groupId}/meeting-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ generate: true }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 401 && json?.error === 'token_expired' && json?.reconnectUrl) {
      return { ok: false, message: 'Reconnect Google Meet to generate a link.', reconnectUrl: json.reconnectUrl };
    }
    const url = json?.join_url;
    if (!res.ok || typeof url !== 'string' || !/^https:\/\//i.test(url)) {
      return { ok: false, message: json?.error ?? 'Could not generate a meeting link.' };
    }
    return {
      ok: true,
      url,
      generatedAt: typeof json?.generated_at === 'string' ? json.generated_at : null,
      expiresAt: typeof json?.expires_at === 'string' ? json.expires_at : null,
    };
  } catch {
    return { ok: false, message: 'Network error. Check your connection and try again.' };
  }
}

// ── The choice ──────────────────────────────────────────────────────────────

/** Old look (flag off) vs design system (new UI): same JSX, two class maps. */
const CHOICE_OLD = {
  connected: "flex items-center gap-1.5 text-xs font-semibold text-brand-deep",
  warn: "rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 space-y-2",
  warnBtn: "inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-background px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50",
  label: "text-xs font-bold uppercase tracking-wider text-muted-foreground",
  input: "mt-1 w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2",
  inputErr: "border-rose-300 focus:ring-rose-300",
  inputOk: "border-border focus:ring-brand",
  err: "mt-1.5 text-xs text-rose-600",
  okLine: "mt-1.5 flex items-center gap-2 text-xs text-muted-foreground min-w-0",
  test: "shrink-0 inline-flex items-center gap-1 font-semibold text-brand-deep hover:underline",
  note: "mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground",
  card: "rounded-xl border transition-colors",
  cardOn: "border-brand bg-brand/5",
  cardOff: "border-border bg-background",
  cardBtn: "w-full flex items-start gap-3 p-3 text-left disabled:cursor-not-allowed",
  radio: "mt-0.5 size-4 shrink-0 rounded-full border-2 grid place-items-center",
  radioOn: "border-brand",
  dot: "size-2 rounded-full bg-brand",
  icon: "size-4 mt-0.5 shrink-0 text-brand-deep",
  title: "block text-sm font-semibold text-ink",
  body: "block text-xs text-muted-foreground mt-0.5",
  kids: "px-3 pb-3",
  radioOff: "border-border",
} as const;
const CHOICE_NEW: Record<keyof typeof CHOICE_OLD, string> = {
  connected: "flex items-center gap-1.5 text-[14px] font-extrabold text-brand-edge",
  warn: "rounded-ds-card bw-hair border-accent-orange bg-surface-card px-ds-3 py-ds-2 text-[14px] text-ink space-y-2",
  warnBtn: "inline-flex h-[42px] items-center gap-1.5 mb-[3px] rounded-ds-btn bw-bold border-ink bg-surface-card px-ds-3 text-[14px] font-extrabold text-ink shadow-edge-ink active:translate-y-[2px] active:shadow-edge-ink-active disabled:opacity-45",
  label: "text-[15px] font-extrabold text-ink",
  input: "mt-1.5 w-full min-w-0 h-[48px] px-3 rounded-ds-btn bw-hair bg-surface-card text-[16px] text-ink focus:outline-none",
  inputErr: "border-danger shadow-[0_0_0_1px_#c2362f]",
  inputOk: "border-border-strong focus:border-brand-edge focus:shadow-[0_0_0_1px_#0f6e3f]",
  err: "mt-1.5 text-[14px] font-bold text-danger",
  okLine: "mt-1.5 flex items-center gap-2 text-[14px] text-ink-muted min-w-0",
  test: "shrink-0 inline-flex min-h-[44px] items-center gap-1 font-extrabold text-ink underline",
  note: "mt-2 flex items-start gap-1.5 text-[13px] leading-relaxed text-ink-muted",
  card: "rounded-ds-card bw-hair transition-colors",
  cardOn: "border-ink bg-[#e6f7ec] shadow-[0_3px_0_rgb(var(--ds-ink))]",
  cardOff: "border-border-strong bg-surface-card",
  cardBtn: "w-full flex items-start gap-3 p-ds-3 min-h-[44px] text-left disabled:cursor-not-allowed",
  radio: "mt-0.5 size-5 shrink-0 rounded-full border-2 grid place-items-center",
  radioOn: "border-ink",
  dot: "size-2.5 rounded-full bg-ink",
  icon: "size-5 mt-0.5 shrink-0 text-ink",
  title: "block text-[16px] font-extrabold text-ink",
  body: "block text-[14px] text-ink-muted mt-0.5",
  kids: "px-ds-3 pb-ds-3",
  radioOff: "border-border-strong",
};
const choiceSkin = (): Record<keyof typeof CHOICE_OLD, string> => (isNewUiEnabled() ? CHOICE_NEW : CHOICE_OLD);

export default function ClassLinkChoice({
  value,
  onChange,
  linkModeAvailable,
  connection,
  onSaveAndConnect,
  busy,
  showErrors,
}: {
  value: ClassLinkDraft;
  onChange: (next: ClassLinkDraft) => void;
  linkModeAvailable: boolean;
  connection: VideoConnection;
  /** The secondary "Save & connect Google Meet" action. Omitted = not offered. */
  onSaveAndConnect?: () => void;
  busy?: boolean;
  /** Show "Enter your class link." for an empty box — set once Save is pressed. */
  showErrors?: boolean;
}) {
  const K = choiceSkin();
  const inputId = useId();
  // Generated links are Google Meet only (Zoom isn't connected on iTutor).
  const generatedName = 'Google Meet';

  const normalised = value.mode === 'custom' ? normalizeClassLinkUrl(value.input) : null;
  const linkError =
    normalised && !normalised.ok && (showErrors || value.input.trim() !== '') ? normalised.error : null;

  // Built as a value, not inline `&&` chains, so a card with nothing extra to
  // say gets no children — and so no empty padded strip under its title.
  let generatedExtra: React.ReactNode = null;
  if (value.mode === 'generated' && connection.status === 'connected') {
    generatedExtra = (
      <div className={K.connected}>
        <Check className="size-3.5" /> {generatedName} is connected.
      </div>
    );
  } else if (value.mode === 'generated' && connection.status === 'not_connected') {
    generatedExtra = (
      <div className={K.warn}>
        <div className="flex items-start gap-2">
          <AlertTriangle className="size-3.5 mt-0.5 shrink-0" />
          <span>
            Google Meet isn&apos;t connected yet. Your schedule will still be saved — connect it, then press
            Generate link before your first class.
          </span>
        </div>
        {onSaveAndConnect && (
          <button
            type="button"
            onClick={onSaveAndConnect}
            disabled={busy}
            className={K.warnBtn}
          >
            <Video className="size-3.5" /> Save &amp; connect Google Meet
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2" role="radiogroup" aria-label="How students join">
      <OptionCard
        selected={value.mode === 'generated'}
        onSelect={() => onChange({ ...value, mode: 'generated' })}
        disabled={busy}
        icon={Video}
        title={`Generate session links with ${generatedName}`}
        body="Press Generate link to create one. Every Join button — yours and your students' — opens it for 30 days. When it expires, generate a new one."
      >
        {generatedExtra}
      </OptionCard>

      {linkModeAvailable && (
        <OptionCard
          selected={value.mode === 'custom'}
          onSelect={() => onChange({ ...value, mode: 'custom' })}
          disabled={busy}
          icon={LinkIcon}
          title="Use my own class link"
          body="Paste the link to your own Zoom, Teams or Meet room. Every Join button for this class opens it."
        >
          {value.mode === 'custom' ? (
            <div>
              <label htmlFor={inputId} className={K.label}>
                Class link <span className={isNewUiEnabled() ? 'text-danger' : 'text-rose-600'}>*</span>
              </label>
              <input
                id={inputId}
                type="text"
                inputMode="url"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                required
                aria-invalid={linkError ? true : undefined}
                value={value.input}
                disabled={busy}
                onChange={(e) => onChange({ ...value, input: e.target.value })}
                placeholder="https://zoom.us/j/…"
                className={cn(
                  K.input,
                  linkError ? K.inputErr : K.inputOk,
                )}
              />
              {linkError && <p className={K.err}>{linkError}</p>}
              {normalised?.ok && (
                <div className={K.okLine}>
                  <Check className={cn('size-3.5 shrink-0', isNewUiEnabled() ? 'text-brand-edge' : 'text-brand-deep')} />
                  <span className="min-w-0 truncate">
                    Students will open <span className="font-medium text-ink">{normalised.url}</span>
                  </span>
                  {/* rel=noopener noreferrer: the link is the tutor's own, but
                      the page it opens gets no handle back to this one. */}
                  <a
                    href={normalised.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={K.test}
                  >
                    Open to test <ExternalLink className="size-3" />
                  </a>
                </div>
              )}
              <p className={K.note}>
                <Check className="size-3 mt-0.5 shrink-0" />
                <span>{OWN_LINK_NOTE}</span>
              </p>
            </div>
          ) : null}
        </OptionCard>
      )}
    </div>
  );
}

function OptionCard({
  selected,
  onSelect,
  disabled,
  icon: Icon,
  title,
  body,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
  icon: any;
  title: string;
  body: string;
  children?: React.ReactNode;
}) {
  const K = choiceSkin();
  return (
    <div className={cn(K.card, selected ? K.cardOn : K.cardOff)}>
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={onSelect}
        disabled={disabled}
        className={K.cardBtn}
      >
        <span
          className={cn(
            K.radio,
            selected ? K.radioOn : K.radioOff,
          )}
        >
          {selected && <span className={K.dot} />}
        </span>
        <Icon className={K.icon} />
        <span className="min-w-0">
          <span className={K.title}>{title}</span>
          <span className={K.body}>{body}</span>
        </span>
      </button>
      {children ? <div className={K.kids}>{children}</div> : null}
    </div>
  );
}

// ── New UI card ─────────────────────────────────────────────────────────────

/**
 * The design-system card behind ClassLinkPanel and LinkRotationBanner when the
 * new UI is on. `attention` is the same yellow as the Sessions tab's "No
 * schedule yet" notice, for a class students can't join yet.
 */
function LinkCardV2({
  icon: Icon,
  title,
  children,
  actions,
  attention,
  role,
}: {
  icon: any;
  title: string;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  attention?: boolean;
  role?: 'status';
}) {
  return (
    <div
      role={role}
      className={cn(
        'flex min-w-0 flex-col gap-ds-3 rounded-ds-card bw-hair p-ds-card sm:flex-row sm:items-center',
        attention ? 'border-accent-yellow bg-accent-yellow/20' : 'border-border bg-surface-card',
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-ds-3">
        <span
          className={cn(
            'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink',
            attention ? 'bg-surface-card' : 'bg-surface-sunken',
          )}
        >
          <Icon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-extrabold leading-5 text-ink [text-wrap:pretty]">{title}</div>
          <div className="mt-[2px] text-[14px] leading-5 text-ink-muted [text-wrap:pretty]">{children}</div>
        </div>
      </div>
      {actions ? (
        <div className="flex flex-wrap gap-ds-2 sm:shrink-0 [&>button]:flex-1 sm:[&>button]:flex-none">{actions}</div>
      ) : null}
    </div>
  );
}

// ── Current state, with Copy and Edit ───────────────────────────────────────

/**
 * The class's current link, as a card (Settings) or a one-line strip
 * (`compact`, the Sessions tab).
 *
 * With `onEdit`, Edit hands off to the caller — the Sessions tab opens the
 * scheduling pop-up straight at its link step, so there is one editor there.
 * Without it the panel edits in place with its own Save, which is how Settings
 * keeps the link out of its draft and its unsaved-changes bar.
 *
 * Custom mode with no link yet ("add link later" in the pop-up) is shown as
 * something to do, in amber, with Add link as its one action — not as an
 * error, because the tutor chose it.
 */
export function ClassLinkPanel({
  groupId,
  tutorId,
  mode,
  url,
  generatedAt,
  linkModeAvailable,
  compact,
  onEdit,
  onSaved,
  onGenerated,
}: {
  groupId: string;
  tutorId?: string | null;
  mode: MeetingLinkMode;
  url: string;
  /** groups.meeting_link_generated_at — when the generated link was made. */
  generatedAt?: string | null;
  linkModeAvailable: boolean;
  compact?: boolean;
  onEdit?: () => void;
  onSaved: (mode: MeetingLinkMode, url: string, setAt: string | null) => void;
  /** Generate link succeeded; the page stores the new link and its date. */
  onGenerated?: (url: string, generatedAt: string | null) => void;
}) {
  const connection = useVideoConnection(tutorId);
  const provider = 'Google Meet';
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ClassLinkDraft>(() => draftFromClass(mode, url));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const [copied, setCopied] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState('');

  // Generated mode's three states: no link yet, a live link (with the date it
  // expires), or an expired one. The expired link is never shown as usable.
  const linkState = { mode, link: url || null, generatedAt: generatedAt ?? null };
  const generatedLive = mode === 'generated' ? liveClassLink(linkState) : null;
  const generatedExpired = mode === 'generated' && isClassLinkExpired(linkState);
  const expiresAt = generatedLive ? linkExpiresAt(generatedAt) : null;
  const expiredOn = generatedExpired ? linkExpiresAt(generatedAt) : null;
  // The link the panel shows and copies: never an expired one.
  const shownUrl = mode === 'custom' ? url : (generatedLive ?? '');

  const generate = async () => {
    setGenerating(true);
    setGenerateError('');
    const r = await generateClassLink(groupId);
    setGenerating(false);
    if (!r.ok) {
      if (r.reconnectUrl) { window.location.href = r.reconnectUrl; return; }
      setGenerateError(r.message);
      return;
    }
    onGenerated?.(r.url, r.generatedAt);
  };

  const generateButton = mode === 'generated' && !generatedLive ? (
    <button
      type="button"
      onClick={generate}
      disabled={generating || connection.status === 'not_connected'}
      className={cn(
        'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-white text-xs font-semibold disabled:opacity-50',
        generatedExpired ? 'bg-amber-600 hover:bg-amber-700' : 'bg-brand hover:bg-brand/90',
      )}
    >
      <RefreshCw className={cn('size-3.5', generating && 'animate-spin')} />
      {generating ? 'Generating…' : generatedExpired ? 'Generate new link' : 'Generate link'}
    </button>
  ) : null;

  const generatedSummary: React.ReactNode =
    mode !== 'generated' ? null : generatedLive ? (
      <>
        Here is your {provider} link for this month:{' '}
        <span className="font-medium text-ink break-all">{displayLink(generatedLive)}</span>
      </>
    ) : generatedExpired ? (
      <span className="text-amber-800 font-semibold">
        This class&apos;s {provider} link expired{expiredOn ? ` on ${formatLinkDate(expiredOn)}` : ''}. Students can&apos;t join until you generate a new one.
      </span>
    ) : (
      <>No meeting link yet. Generate one with {provider} — every Join button opens it for 30 days.</>
    );

  // Changing a generated class to... generated is the only thing left to do
  // when the own-link option is unavailable, so there is nothing to edit.
  const canEdit = linkModeAvailable || mode === 'custom';

  const startEdit = () => {
    if (onEdit) { onEdit(); return; }
    setDraft(draftFromClass(mode, url));
    setError('');
    setShowErrors(false);
    setEditing(true);
  };

  const save = async (thenConnect: boolean) => {
    const resolved = resolveClassLinkDraft(draft);
    if (!resolved.ok) {
      setShowErrors(true);
      setError(resolved.error);
      return;
    }
    if (classLinkChanged(resolved, { mode, url })) {
      setSaving(true);
      setError('');
      const r = await saveClassLink(groupId, resolved);
      setSaving(false);
      if (!r.ok) { setError(r.message); return; }
      onSaved(r.mode, r.url, r.setAt);
    }
    setEditing(false);
    if (thenConnect) window.location.href = connectUrl(groupId);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shownUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked — the link is on screen to copy by hand */
    }
  };

  const copyButton = shownUrl ? (
    <button
      type="button"
      onClick={copy}
      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-background text-xs font-semibold text-ink hover:bg-muted"
    >
      {copied ? <Check className="size-3.5 text-brand-deep" /> : <Copy className="size-3.5" />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  ) : null;

  const editButton = canEdit ? (
    <button
      type="button"
      onClick={startEdit}
      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-background text-xs font-semibold text-ink hover:bg-muted"
    >
      <Pencil className="size-3.5" /> {mode === 'custom' ? 'Edit' : 'Change'}
    </button>
  ) : null;

  const notConnected =
    mode === 'generated' && connection.status === 'not_connected' ? (
      <span className="text-amber-700">
        {' '}Google Meet isn&apos;t connected yet —{' '}
        <a href={connectUrl(groupId)} className="font-semibold text-brand-deep hover:underline">connect it</a>
        {' '}before your first class.
      </span>
    ) : null;

  const newUi = isNewUiEnabled();

  const editor = editing && (
    <div className="space-y-3">
      <ClassLinkChoice
        value={draft}
        onChange={(next) => { setDraft(next); setError(''); }}
        linkModeAvailable={linkModeAvailable}
        connection={connection}
        onSaveAndConnect={() => save(true)}
        busy={saving}
        showErrors={showErrors}
      />
      {error && (
        newUi
          ? <p role="alert" className="m-0 text-[14px] font-bold text-danger">{error}</p>
          : <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-700">{error}</div>
      )}
      {newUi ? (
        <div className="flex flex-wrap gap-ds-2 sm:justify-end [&>button]:flex-1 sm:[&>button]:flex-none">
          <Button variant="outline" onClick={() => setEditing(false)} disabled={saving}>Cancel</Button>
          <Button onClick={() => save(false)} disabled={saving}>{saving ? 'Saving…' : 'Save class link'}</Button>
        </div>
      ) : (
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => setEditing(false)}
          disabled={saving}
          className="px-3 py-1.5 rounded-lg text-sm text-muted-foreground hover:bg-muted"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => save(false)}
          disabled={saving}
          className="px-4 py-1.5 rounded-lg bg-brand text-white text-sm font-semibold hover:bg-brand/90 disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save class link'}
        </button>
      </div>
      )}
    </div>
  );

  // Own link chosen, none saved yet. Join can't work, so this is the one thing
  // the panel asks for — Add link replaces Edit rather than sitting beside it.
  const pending = mode === 'custom' && !url;
  const pendingText = "Add your class link — students can't join until you do.";
  const addLinkButton = (
    <button
      type="button"
      onClick={startEdit}
      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700"
    >
      <LinkIcon className="size-3.5" /> Add link
    </button>
  );

  // New UI: one card for both places. Same states and actions as below.
  if (newUi) {
    if (editing) return <div className="min-w-0">{editor}</div>;

    const title = pending
      ? 'Add your class link'
      : mode === 'custom'
        ? 'Your own class link'
        : generatedLive
          ? `Your ${provider} link for this month`
          : generatedExpired
            ? `Your ${provider} link expired${expiredOn ? ` on ${formatLinkDate(expiredOn)}` : ''}`
            : 'No meeting link yet';

    const body = pending
      ? "Students can't join until you do."
      : mode === 'custom' || generatedLive
        ? 'Every Join button for this class opens it.'
        : generatedExpired
          ? "Students can't join until you generate a new one."
          : `Generate one with ${provider}. Every Join button opens it for 30 days.`;

    return (
      <LinkCardV2
        icon={pending || generatedExpired ? AlertTriangle : mode === 'custom' ? LinkIcon : Video}
        title={title}
        attention={pending || generatedExpired}
        actions={
          pending ? (
            <Button size="sm" onClick={startEdit}><LinkIcon className="size-4" /> Add link</Button>
          ) : (
            <>
              {mode === 'generated' && !generatedLive && (
                <Button size="sm" onClick={generate} disabled={generating || connection.status === 'not_connected'}>
                  <RefreshCw className={cn('size-4', generating && 'animate-spin')} />
                  {generating ? 'Generating…' : 'Generate link'}
                </Button>
              )}
              {shownUrl && (
                <Button variant="outline" size="sm" onClick={copy}>
                  {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              )}
              {canEdit && (
                <Button variant="outline" size="sm" onClick={startEdit}>
                  <Pencil className="size-4" /> {mode === 'custom' ? 'Edit' : 'Change'}
                </Button>
              )}
            </>
          )
        }
      >
        {shownUrl && (
          <span className="block font-extrabold text-ink break-all">{compact ? displayLink(shownUrl) : shownUrl}</span>
        )}
        {body}
        {mode === 'generated' && connection.status === 'not_connected' && (
          <span className="mt-ds-1 block">
            Google Meet isn&apos;t connected yet.{' '}
            <a href={connectUrl(groupId)} className="font-extrabold text-ink underline">Connect it</a>
            {' '}before your first class.
          </span>
        )}
        {mode === 'custom' && !compact && <span className="mt-ds-1 block text-[13px]">{OWN_LINK_NOTE}</span>}
        {generateError && (
          <span role="alert" className="mt-ds-1 block font-bold text-danger">{generateError}</span>
        )}
      </LinkCardV2>
    );
  }

  if (compact) {
    return (
      <div className="space-y-3">
        {pending ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center gap-2 flex-wrap">
            <AlertTriangle className="size-3.5 shrink-0 text-amber-600" />
            <span className="min-w-0 flex-1 font-semibold">{pendingText}</span>
            {!editing && addLinkButton}
          </div>
        ) : (
          <div className={cn(
            'rounded-xl border px-3 py-2 text-xs flex items-center gap-2 flex-wrap',
            generatedExpired ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-dashed border-border bg-muted/30 text-muted-foreground',
          )}>
            {mode === 'custom'
              ? <LinkIcon className="size-3.5 shrink-0 text-brand-deep" />
              : <Video className="size-3.5 shrink-0 text-brand-deep" />}
            <span className="min-w-[min(100%,14rem)] flex-1">
              {mode === 'custom' ? (
                <>Students join with your own link · <span className="font-medium text-ink break-all">{displayLink(url)}</span></>
              ) : (
                <>
                  {generatedSummary}
                  {notConnected}
                </>
              )}
            </span>
            {copyButton}
            {generateButton}
            {!editing && editButton}
          </div>
        )}
        {generateError && <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">{generateError}</div>}
        {editor}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {!editing ? (
        <div
          className={cn(
            'rounded-xl border p-4 flex flex-col sm:flex-row sm:items-start gap-3',
            pending ? 'border-amber-200 bg-amber-50' : 'border-border',
          )}
        >
          <div
            className={cn(
              'size-9 rounded-xl grid place-items-center shrink-0',
              pending ? 'bg-amber-100 text-amber-700' : 'bg-brand/10 text-brand-deep',
            )}
          >
            {pending ? <AlertTriangle className="size-4" /> : mode === 'custom' ? <LinkIcon className="size-4" /> : <Video className="size-4" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className={cn('text-sm font-semibold', pending ? 'text-amber-900' : 'text-ink')}>
              {pending ? pendingText : mode === 'custom' ? 'Your own class link' : `Generated ${provider} links`}
            </div>
            <div className={cn('text-xs mt-0.5', pending ? 'text-amber-800' : 'text-muted-foreground')}>
              {mode === 'custom'
                ? pending
                  ? 'This class uses your own Zoom, Teams or Meet room. Every Join button — yours and your students\' — will open it once it\'s added.'
                  : 'Every Join button for this class — yours and your students\' — opens this link.'
                : generatedSummary}
              {notConnected}
            </div>
            {mode === 'custom' && url && <div className="mt-2 text-xs font-medium text-ink break-all">{url}</div>}
            {mode === 'custom' && <p className="mt-2 text-[11px] text-muted-foreground">{OWN_LINK_NOTE}</p>}
            {generateError && <p className="mt-2 text-xs text-rose-700">{generateError}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {pending ? addLinkButton : (
              <>
                {copyButton}
                {generateButton}
                {editButton}
              </>
            )}
          </div>
        </div>
      ) : (
        editor
      )}
    </div>
  );
}

// ── Month-end rotation banner ───────────────────────────────────────────────

/** Per class, so "Not now" on one class doesn't silence another. */
function rotationDismissKey(groupId: string): string {
  return `itutor:link-rotation-dismissed:${groupId}`;
}

/**
 * "Recommended: rotate your class link", at the top of the Sessions tab.
 * A recommendation only: the current link keeps working, nothing is blocked,
 * and iTutor never replaces or expires a tutor's own link.
 *
 * Shown for a custom-mode class with a link saved, once isRotationDue says the
 * link predates the latest month-end window, and until a new link is saved —
 * the caller passes the fresh meeting_link_set_at from the save, so it goes
 * away the moment the tutor rotates. The caller decides whether the class has
 * a link to rotate at all: an in-person-only class, or a database without
 * migration 263 (where every setAt reads as unknown, i.e. due forever), must
 * not render this.
 *
 * "Not now" is remembered per class in localStorage as the window it was
 * dismissed in (rotationWindowStart), so it stays quiet for the rest of that
 * window and comes back when the next one opens. Storage can throw (private
 * windows, blocked site data); the banner then just can't remember, and "Not
 * now" still hides it for as long as this component is mounted.
 *
 * Renders nothing until mounted: both the stored dismissal and "today" are
 * browser-only facts, and reading them during the first render would differ
 * from a server render.
 */
export function LinkRotationBanner({
  groupId,
  mode,
  url,
  setAt,
  onRotate,
}: {
  groupId: string;
  mode: MeetingLinkMode;
  url: string;
  setAt: string | null;
  /** Opens the link editor — the same action as Edit on the Class link strip. */
  onRotate: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [dismissedWindow, setDismissedWindow] = useState<string | null>(null);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(rotationDismissKey(groupId));
    } catch {
      /* storage unavailable — nothing remembered */
    }
    setDismissedWindow(stored);
    setMounted(true);
  }, [groupId]);

  if (!mounted || mode !== 'custom' || !url || !isRotationDue(setAt)) return null;

  const today = trinidadToday();
  const windowStart = rotationWindowStart(today);
  if (dismissedWindow === windowStart) return null;

  const dismiss = () => {
    setDismissedWindow(windowStart);
    try {
      window.localStorage.setItem(rotationDismissKey(groupId), windowStart);
    } catch {
      /* storage unavailable — hidden until the tab remounts */
    }
  };

  // Due stays due past the window until a new link is saved, and a link from
  // before migration 263 has no date at all, so "it's the end of the month"
  // is only said when it is.
  const body = inRotationWindow(today)
    ? "It's the end of the month. We recommend creating a new meeting link in Zoom, Teams or Meet and pasting it here, so students who have left the class can't keep joining. Your current link keeps working either way."
    : "This class is still using a link from before the last month end. We recommend creating a new meeting link in Zoom, Teams or Meet and pasting it here, so students who have left the class can't keep joining. Your current link keeps working either way.";

  if (isNewUiEnabled()) {
    return (
      <LinkCardV2
        role="status"
        icon={RefreshCw}
        title="Recommended: rotate your class link"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={dismiss}>Not now</Button>
            <Button size="sm" onClick={onRotate}><LinkIcon className="size-4" /> Paste new link</Button>
          </>
        }
      >
        {body}
      </LinkCardV2>
    );
  }

  return (
    <div role="status" className="rounded-2xl border border-border bg-muted/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
      <div className="flex items-start gap-3 flex-1 min-w-0">
        <div className="size-9 rounded-xl bg-brand/10 grid place-items-center shrink-0">
          <RefreshCw className="size-4 text-brand-deep" />
        </div>
        <div className="text-sm text-ink min-w-0">
          <div className="font-semibold">Recommended: rotate your class link</div>
          <div className="text-xs text-muted-foreground mt-0.5">{body}</div>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0 sm:justify-end">
        <button
          type="button"
          onClick={dismiss}
          className="px-3 py-2 rounded-lg text-xs font-semibold text-muted-foreground hover:bg-muted"
        >
          Not now
        </button>
        <button
          type="button"
          onClick={onRotate}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-brand text-white text-xs font-semibold hover:bg-brand/90"
        >
          <LinkIcon className="size-3.5" /> Paste new link
        </button>
      </div>
    </div>
  );
}
