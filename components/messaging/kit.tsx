'use client';

/**
 * The parts every new-UI Messages screen is built from (student, tutor,
 * parent), drawn from the Figma "iTutor Messages" doc (Student UI file):
 * S22-1 inbox, S22-2 thread, TM01-TM04 teacher, P13-1/P13-2 parent, and the
 * "Every state at a glance" sheet (bubbles, labels and row markers).
 *
 *   RoleLabel     TEACHER yellow · STUDENT green · PARENT navy · READ ONLY grey
 *   UnreadCount   the red square count on a row
 *   FilterChips   All · Teachers · Unread … (pill, ink when on)
 *   InboxRow      avatar, name + role label, preview, time, unread / lock
 *   ThreadTop     back arrow, avatar, name, subtitle, search icon
 *   PrivacyNote   the lock line at the top of a private thread
 *   Composer      paperclip (attach sheet), pill field, round green send / mic
 *
 * Squads (S22's "SQUAD" rows and chats) do not exist in the product yet, so
 * there is no Squads chip and no squad label.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Camera,
  FileText,
  Image as ImageIcon,
  LockSimple,
  MagnifyingGlass,
  Microphone,
  Paperclip,
  PaperPlaneRight,
  X,
} from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { Sheet } from '@/components/parent/v2/Sheet';
import {
  attachmentKindOf,
  attachmentProblem,
  MESSAGE_ATTACHMENT_ACCEPT,
} from '@/lib/utils/messageAttachments';
import { createVoiceRecorder, voiceBlob, VOICE_NOTE_MAX_SECONDS } from '@/lib/messaging/media';

export const PARENT_NAVY = '#12294b';

/* ─── labels ─────────────────────────────────────────── */

export function roleKey(role: string | null | undefined): 'tutor' | 'student' | 'parent' | 'support' | null {
  const r = (role ?? '').toLowerCase();
  if (r === 'tutor' || r === 'teacher') return 'tutor';
  if (r === 'student') return 'student';
  if (r === 'parent') return 'parent';
  if (r === 'admin' || r === 'support') return 'support';
  return null;
}

export function RoleLabel({ role, readOnly, className }: { role?: string | null; readOnly?: boolean; className?: string }) {
  if (readOnly) {
    return (
      <span className={cn('shrink-0 rounded-[4px] bg-surface-sunken px-[6px] py-[1px] font-body text-[10px] font-extrabold tracking-[0.08em] text-ink-muted', className)}>
        READ ONLY
      </span>
    );
  }
  const k = roleKey(role);
  if (!k || k === 'support') return null;
  const styles = {
    tutor: 'bg-accent-yellow text-ink bw-hair border-ink',
    student: 'bg-brand text-ink',
    parent: 'text-white',
  }[k];
  return (
    <span
      style={k === 'parent' ? { background: PARENT_NAVY } : undefined}
      className={cn('shrink-0 rounded-[4px] px-[6px] py-[1px] font-body text-[10px] font-extrabold tracking-[0.08em]', styles, className)}
    >
      {k === 'tutor' ? 'TEACHER' : k.toUpperCase()}
    </span>
  );
}

export function UnreadCount({ n }: { n: number }) {
  if (!(n > 0)) return null;
  return (
    <span
      aria-label={`${n} unread`}
      style={{ background: UNREAD_ORANGE }}
      className="inline-flex h-[20px] min-w-[20px] shrink-0 items-center justify-center rounded-[4px] px-[5px] font-body text-[11px] font-extrabold tabular-nums text-white"
    >
      {n > 9 ? '9+' : n}
    </span>
  );
}

/* ─── role colour key (owner-approved, 13 Dec 2026) ──── */
//
// One mark per role, the same everywhere: Student = green circle, Parent =
// navy rounded square, Teacher = yellow diamond. It sits as a 17 px badge on
// a 48 px avatar (scaled for other sizes), stroked in the page colour so it
// reads as cut out of the avatar, and in the key row above an inbox.

export const UNREAD_ORANGE = '#e8613a';
const PAGE_BG = '#f2f4ef'; // surface-page

type MarkRole = 'student' | 'parent' | 'tutor';

export const ROLE_MARK: Record<MarkRole, { color: string; label: string; ink: string }> = {
  student: { color: '#32cc6e', label: 'Student', ink: 'text-ink' },
  parent: { color: PARENT_NAVY, label: 'Parent', ink: 'text-white' },
  tutor: { color: '#f5b81c', label: 'Teacher', ink: 'text-ink' },
};

function markRole(role: string | null | undefined): MarkRole | null {
  const k = roleKey(role);
  return k === 'student' || k === 'parent' || k === 'tutor' ? k : null;
}

/** The bare shape: circle, rounded square or diamond. `stroke` adds the page-colour cut-out ring. */
export function RoleMark({ role, size = 14, stroke = false }: { role: MarkRole; size?: number; stroke?: boolean }) {
  const { color } = ROLE_MARK[role];
  // Drawn on a 17-unit grid; a 2.5-unit stroke sits half inside the shape, so
  // shapes are inset by 1.25 to keep the ring inside the box.
  const ring = stroke ? { stroke: PAGE_BG, strokeWidth: 2.5, strokeLinejoin: 'round' as const } : {};
  const inset = stroke ? 1.25 : 0;
  return (
    <svg width={size} height={size} viewBox="0 0 17 17" aria-hidden focusable="false" className="block shrink-0">
      {role === 'student' ? (
        <circle cx="8.5" cy="8.5" r={8.5 - inset} fill={color} {...ring} />
      ) : role === 'parent' ? (
        <rect x={inset} y={inset} width={17 - inset * 2} height={17 - inset * 2} rx="4" fill={color} {...ring} />
      ) : (
        <polygon
          points={stroke ? '8.5,1.6 15.4,8.5 8.5,15.4 1.6,8.5' : '8.5,0 17,8.5 8.5,17 0,8.5'}
          fill={color}
          {...ring}
        />
      )}
    </svg>
  );
}

/** The role badge at an avatar's bottom-right. Announced as the role. */
export function RoleBadge({ role, size = 17 }: { role: string | null | undefined; size?: number }) {
  const r = markRole(role);
  if (!r) return null;
  return (
    <span role="img" aria-label={ROLE_MARK[r].label} className="absolute bottom-[-3px] right-[-3px] block leading-none">
      <RoleMark role={r} size={size} stroke />
    </span>
  );
}

/** "Colour key" row above a list: only the roles present in that view. */
export function ColourKey({ roles }: { roles: Array<string | null | undefined> }) {
  const present = new Set(roles.map(markRole).filter(Boolean) as MarkRole[]);
  const order: MarkRole[] = ['student', 'parent', 'tutor'];
  const shown = order.filter((r) => present.has(r));
  if (shown.length === 0) return null;
  return (
    <ul aria-label="Colour key" className="m-0 flex list-none flex-wrap items-center gap-x-ds-4 gap-y-ds-1 p-0 px-ds-1">
      {shown.map((r) => (
        <li key={r} className="flex items-center gap-[6px] font-body text-[13px] font-extrabold text-ink-muted">
          <RoleMark role={r} size={14} />
          {ROLE_MARK[r].label}
        </li>
      ))}
    </ul>
  );
}

/* ─── avatar ─────────────────────────────────────────── */

export function initialsOf(name: string): string {
  return (
    name
      .replace(/^(Mr\.?|Ms\.?|Mrs\.?|Dr\.?)\s+/i, '')
      .split(/\s+/)
      .map((w) => w[0])
      .filter(Boolean)
      .slice(0, 2)
      .join('')
      .toUpperCase() || '?'
  );
}

/**
 * A person's avatar: their photo, or their initials (people, never subject
 * codes). Colour key: no photo = filled in the role colour; photo = a 3 px
 * role-colour border. `badge` adds the role mark at the bottom-right.
 */
export function ChatAvatar({
  name,
  src,
  role,
  size = 48,
  badge = false,
}: {
  name: string;
  src?: string | null;
  role?: string | null;
  size?: number;
  badge?: boolean;
}) {
  const k = roleKey(role);
  const mark = markRole(role);
  const tone = mark ? ROLE_MARK[mark] : null;
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  const safe = src && /^https:\/\//i.test(src) && !failed ? src : null;
  // 48 → radius 12, badge 17 (the approved spec); other sizes scale.
  const radius = Math.max(6, Math.round(size / 4));
  const badgeSize = Math.max(12, Math.round((size * 17) / 48));
  const face = (
    <span
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        // Inline, not classes: tailwind-merge drops custom border widths.
        ...(safe && tone ? { border: `3px solid ${tone.color}` } : null),
        ...(!safe && tone ? { background: tone.color } : null),
      }}
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden font-body font-extrabold',
        size >= 40 ? 'text-[14px]' : 'text-[11px]',
        safe
          ? 'bg-surface-sunken'
          : tone
            ? tone.ink
            : k === 'support'
              ? 'bg-ink text-brand'
              : 'bg-ink text-white'
      )}
    >
      {safe ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={safe} alt="" onError={() => setFailed(true)} className="h-full w-full object-cover" />
      ) : (
        initialsOf(name)
      )}
    </span>
  );
  if (!badge || !mark) return face;
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {face}
      <RoleBadge role={role} size={badgeSize} />
    </span>
  );
}

/* ─── inbox ──────────────────────────────────────────── */

export function FilterChips<T extends string>({
  options,
  value,
  onChange,
  label = 'Filter conversations',
}: {
  options: { id: T; label: string; count?: number | null }[];
  value: T;
  onChange: (v: T) => void;
  label?: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="-mx-ds-1 flex gap-ds-2 overflow-x-auto px-ds-1 pb-[2px] [scrollbar-width:none]">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(o.id)}
            className={cn(
              'ds-press inline-flex h-[38px] shrink-0 items-center gap-[6px] rounded-full border-0 px-[16px] font-body text-[14px] font-extrabold cursor-pointer',
              'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
              on ? 'bg-ink text-on-ink' : 'bg-surface-sunken text-ink'
            )}
          >
            {o.label}
            {o.count ? <span className={cn('tabular-nums', on ? 'text-brand' : 'text-ink-muted')}>{o.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

export function InboxSearch({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="relative block">
      <span className="sr-only">Search messages</span>
      <MagnifyingGlass
        size={18}
        weight="bold"
        aria-hidden
        className="pointer-events-none absolute left-ds-3 top-1/2 -translate-y-1/2 text-ink-muted"
      />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search messages"
        className="h-11 w-full rounded-ds-sm bw-hair border-ink bg-surface-card pl-[40px] pr-ds-3 font-body text-[15px] text-ink placeholder:text-ink-muted focus:[outline-style:solid] focus:outline-2 focus:outline-ink"
      />
    </label>
  );
}

export function InboxRow({
  name,
  role,
  avatar,
  sub,
  preview,
  time,
  unread = 0,
  active,
  locked,
  readOnly,
  onClick,
}: {
  name: string;
  role?: string | null;
  avatar?: string | null;
  /** A short line under the name, e.g. "About Liam" on a parent's row. */
  sub?: ReactNode;
  preview: ReactNode;
  time?: string | null;
  unread?: number;
  active?: boolean;
  locked?: boolean;
  readOnly?: boolean;
  onClick: () => void;
}) {
  const bold = unread > 0;
  return (
    <li className="bw-b-hair border-line-soft last:border-b-0">
      <button
        type="button"
        onClick={onClick}
        aria-current={active ? 'true' : undefined}
        className={cn(
          'flex w-full items-center gap-ds-3 border-0 bg-transparent px-ds-1 py-[14px] text-left cursor-pointer',
          '[@media(hover:hover)_and_(pointer:fine)]:hover:bg-[var(--ds-hover-surface)]',
          'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink',
          active && 'bg-surface-sunken'
        )}
      >
        {/* The role reads from the badge and the colour key above the list. */}
        <ChatAvatar name={name} src={avatar} role={role} size={48} badge />
        <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
          <span className="flex min-w-0 items-center gap-[6px]">
            <span className="min-w-0 truncate font-display text-[16px] font-extrabold text-ink">{name}</span>
            {readOnly ? <RoleLabel readOnly /> : null}
          </span>
          {sub ? <span className="min-w-0 truncate font-body text-[13px] font-extrabold text-ink-muted">{sub}</span> : null}
          <span className={cn('min-w-0 truncate font-body text-[14px]', bold ? 'font-extrabold text-ink' : 'text-ink-muted')}>
            {preview}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-[6px] self-start pt-[2px]">
          {time ? <span className="font-body text-[12px] text-ink-muted">{time}</span> : null}
          {locked ? <LockSimple size={18} aria-label="Locked" className="text-ink-muted" /> : <UnreadCount n={unread} />}
        </span>
      </button>
    </li>
  );
}

export function InboxList({ children }: { children: ReactNode }) {
  return <ul className="m-0 flex list-none flex-col p-0">{children}</ul>;
}

/** How many inbox rows render before "Load more". */
export const INBOX_PAGE = 30;

/**
 * Renders a long inbox a page at a time. `resetKey` (filter + search) starts
 * over at one page whenever it changes.
 */
export function useInboxPaging<T>(items: T[], resetKey: string) {
  const [limit, setLimit] = useState(INBOX_PAGE);
  useEffect(() => setLimit(INBOX_PAGE), [resetKey]);
  return {
    visible: items.length > limit ? items.slice(0, limit) : items,
    remaining: Math.max(0, items.length - limit),
    more: () => setLimit((n) => n + INBOX_PAGE),
  };
}

export function LoadMoreRows({ remaining, onMore }: { remaining: number; onMore: () => void }) {
  if (remaining <= 0) return null;
  return (
    <div className="flex justify-center pt-ds-3">
      <button
        type="button"
        onClick={onMore}
        className="ds-press inline-flex h-11 items-center rounded-full border-0 bg-surface-sunken px-[18px] font-body text-[14px] font-extrabold text-ink cursor-pointer focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        Load more ({remaining})
      </button>
    </div>
  );
}

/* ─── thread ─────────────────────────────────────────── */

export function ThreadTop({
  name,
  sub,
  avatar,
  role,
  onBack,
  backLabel = 'Back to Messages',
  right,
  profileHref,
}: {
  name: string;
  sub?: ReactNode;
  avatar?: string | null;
  role?: string | null;
  onBack?: () => void;
  backLabel?: string;
  right?: ReactNode;
  /** Makes the photo and name one link to the person's profile. */
  profileHref?: string | null;
}) {
  const who = (
    <>
      <ChatAvatar name={name} src={avatar} role={role} size={40} badge />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-display text-[17px] font-extrabold text-ink">{name}</span>
        {sub ? <span className="truncate font-body text-[13px] text-ink-muted">{sub}</span> : null}
      </span>
    </>
  );
  return (
    <div className="flex min-w-0 items-center gap-ds-2">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          aria-label={backLabel}
          className="-ml-ds-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-ds-full border-0 bg-transparent text-ink cursor-pointer hover:bg-surface-sunken"
        >
          <ArrowLeft size={22} weight="bold" aria-hidden />
        </button>
      ) : null}
      {profileHref ? (
        <Link
          href={profileHref}
          aria-label={`${name}, view profile`}
          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-ds-3 rounded-ds-sm text-left no-underline focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          {who}
        </Link>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-ds-3">{who}</div>
      )}
      {right ? <div className="flex shrink-0 items-center">{right}</div> : null}
    </div>
  );
}

/**
 * The chat header pinned to the top of the screen on a phone while the
 * conversation scrolls under it (WhatsApp). Sticky to the viewport: the shell
 * hides its own top bar in a phone thread, and html/body clip rather than
 * hide overflow, so nothing above turns into a scroll box. The negative
 * margins cancel the shell's <main> padding so the bar runs edge to edge.
 */
export function PinnedThreadBar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky top-0 z-10 -mx-ds-4 -mt-[calc(16px+env(safe-area-inset-top,0px))] bw-b-hair border-line-soft bg-surface-page px-ds-4 pb-ds-2 pt-[calc(8px+env(safe-area-inset-top,0px))] md:-mx-ds-8 md:-mt-ds-5 md:px-ds-8 md:pt-ds-2">
      {children}
    </div>
  );
}

export function PrivacyNote({ children }: { children: ReactNode }) {
  return (
    <p role="note" className="m-0 flex items-start justify-center gap-ds-2 px-ds-4 text-center font-body text-[13px] font-extrabold leading-[18px] text-ink-muted">
      <LockSimple size={15} weight="bold" aria-hidden className="mt-[1px] shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** Big icon tile + title + body, for empty and locked states (S22-10, TM06, P13-3). */
export function StateNote({
  icon,
  title,
  body,
  action,
}: {
  icon: ReactNode;
  title: string;
  body?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-ds-3 px-ds-4 py-ds-8 text-center">
      <span className="flex h-[72px] w-[72px] items-center justify-center rounded-ds-card bw-bold border-ink bg-surface-card text-ink shadow-edge-ink">
        {icon}
      </span>
      <p className="m-0 font-display text-[26px] font-extrabold leading-[1.1] text-ink">{title}</p>
      {body ? <p className="m-0 max-w-[340px] font-body text-[15px] text-ink-muted">{body}</p> : null}
      {action}
    </div>
  );
}

/* ─── composer ───────────────────────────────────────── */

export type Outgoing = { blob: File | Blob; kind: 'image' | 'file' | 'voice' };

export interface AttachExtra {
  id: string;
  label: string;
  icon: ReactNode;
  /** Highlighted like the teacher's Lesson tile (TM04). */
  accent?: boolean;
  onPick: () => void;
}

function fmtSecs(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Paperclip → attach sheet (Photo, Camera, Document, plus `extras` such as the
 * teacher's "Class or offer"), pill field, round green send. With nothing
 * typed the round button records a voice note (S22-13).
 *
 * `onSend` resolves true when the message went, which clears the field.
 */
export function Composer({
  placeholder,
  sending,
  onSend,
  onError,
  extras = [],
  sheetTitle = 'Share in this chat',
  inputId = 'message-draft',
}: {
  placeholder: string;
  sending: boolean;
  onSend: (text: string, attachment?: Outgoing) => Promise<boolean>;
  onError: (message: string | null) => void;
  extras?: AttachExtra[];
  sheetTitle?: string;
  inputId?: string;
}) {
  const [draft, setDraft] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [sheet, setSheet] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recSecs, setRecSecs] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recChunks = useRef<Blob[]>([]);
  const recSend = useRef(false);
  const recTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const photoInput = useRef<HTMLInputElement | null>(null);
  const cameraInput = useRef<HTMLInputElement | null>(null);
  const docInput = useRef<HTMLInputElement | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(
    () => () => {
      if (recTimer.current) clearInterval(recTimer.current);
      recSend.current = false;
      if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
    },
    []
  );

  const pickFile = (f: File | undefined) => {
    setSheet(false);
    if (!f) return;
    // Images are shrunk before upload, so only a non-image is held to the cap.
    const problem = f.type.startsWith('image/') ? (attachmentKindOf(f) ? null : attachmentProblem(f)) : attachmentProblem(f);
    if (problem) {
      onError(problem);
      return;
    }
    onError(null);
    setFile(f);
  };

  const send = async () => {
    const text = draft.trim();
    if ((!text && !file) || sending) return;
    const kind = file ? attachmentKindOf(file) : null;
    if (file && (!kind || kind === 'voice')) {
      onError('You can send photos, PDFs and voice notes only.');
      return;
    }
    const ok = await onSend(text, file && kind ? { blob: file, kind } : undefined);
    if (ok) {
      setDraft('');
      setFile(null);
      // Like WhatsApp: the field stays open, ready for the next message.
      fieldRef.current?.focus({ preventScroll: true });
    }
  };

  const stopRecording = (andSend: boolean) => {
    recSend.current = andSend;
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  };

  const startRecording = async () => {
    onError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = createVoiceRecorder(stream);
      recChunks.current = [];
      recSend.current = false;
      rec.ondataavailable = (e) => {
        if (e.data.size) recChunks.current.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recTimer.current) clearInterval(recTimer.current);
        setRecording(false);
        const blob = voiceBlob(recChunks.current, rec);
        if (recSend.current && blob.size > 0) void onSend('', { blob, kind: 'voice' });
      };
      recorderRef.current = rec;
      rec.start();
      setRecSecs(0);
      setRecording(true);
      recTimer.current = setInterval(() => setRecSecs((s) => s + 1), 1000);
    } catch {
      onError('Your microphone is not available. Check the browser’s permission and try again.');
    }
  };

  useEffect(() => {
    if (recording && recSecs >= VOICE_NOTE_MAX_SECONDS) stopRecording(true);
  }, [recording, recSecs]);

  const roundBtn =
    'flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-ds-full bw-bold border-ink bg-brand text-ink cursor-pointer shadow-edge-ink disabled:opacity-50';

  if (recording) {
    // S22-13: red-tinted bar, timer, waveform-ish pulse, send.
    return (
      <div className="flex items-center gap-ds-2 bg-[#fde8e1] px-ds-3 py-ds-2">
        <button
          type="button"
          onClick={() => stopRecording(false)}
          aria-label="Discard voice note"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-ds-full border-0 bg-transparent text-ink cursor-pointer"
        >
          <X size={18} weight="bold" aria-hidden />
        </button>
        <p className="m-0 flex min-w-0 flex-1 items-center gap-ds-2 font-body text-[15px] font-extrabold tabular-nums text-ink" aria-live="polite">
          <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-ds-full bg-danger" aria-hidden />
          {fmtSecs(recSecs)}
          <span className="font-normal text-ink-muted">/ {fmtSecs(VOICE_NOTE_MAX_SECONDS)}</span>
        </p>
        <button type="button" onClick={() => stopRecording(true)} aria-label="Send voice note" className={roundBtn}>
          <PaperPlaneRight size={20} weight="bold" aria-hidden />
        </button>
      </div>
    );
  }

  const tile = (label: string, icon: ReactNode, onClick: () => void, accent?: boolean) => (
    <button
      key={label}
      type="button"
      onClick={onClick}
      className="flex w-[72px] flex-col items-center gap-[6px] border-0 bg-transparent p-0 font-body text-[13px] font-extrabold text-ink cursor-pointer"
    >
      <span
        className={cn(
          'flex h-[52px] w-[52px] items-center justify-center rounded-ds-sm bw-bold border-ink shadow-edge-ink',
          accent ? 'bg-accent-yellow' : 'bg-surface-card'
        )}
      >
        {icon}
      </span>
      {label}
    </button>
  );

  return (
    <form
      className="flex flex-col gap-ds-2 px-ds-3 py-ds-2"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <input ref={photoInput} type="file" className="hidden" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pickFile(f); }} />
      <input ref={cameraInput} type="file" className="hidden" accept="image/*" capture="environment" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pickFile(f); }} />
      <input ref={docInput} type="file" className="hidden" accept={MESSAGE_ATTACHMENT_ACCEPT} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pickFile(f); }} />

      {file ? (
        <div className="flex items-center gap-ds-2 self-start rounded-ds-sm bg-surface-sunken px-ds-2 py-ds-1 font-body text-[13px] text-ink">
          <Paperclip size={14} weight="bold" aria-hidden className="shrink-0" />
          <span className="max-w-[220px] truncate">{file.name}</span>
          <button type="button" onClick={() => setFile(null)} aria-label="Remove attachment" className="flex border-0 bg-transparent p-0 text-ink cursor-pointer">
            <X size={14} weight="bold" aria-hidden />
          </button>
        </div>
      ) : null}

      <div className="flex items-center gap-ds-2">
        <button
          type="button"
          onClick={() => setSheet(true)}
          disabled={sending}
          aria-label="Attach"
          className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-ds-full border-0 bg-transparent text-ink cursor-pointer hover:bg-surface-sunken disabled:opacity-45"
        >
          <Paperclip size={22} weight="bold" aria-hidden />
        </button>
        <label className="sr-only" htmlFor={inputId}>
          {placeholder}
        </label>
        <textarea
          id={inputId}
          ref={fieldRef}
          rows={1}
          value={draft}
          // readOnly, not disabled: a disabled field loses focus, which closes
          // the keyboard after every send.
          readOnly={sending}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={placeholder}
          className="max-h-32 min-h-[44px] min-w-0 flex-1 resize-none rounded-[22px] bw-hair border-ink bg-surface-card px-[16px] py-[11px] font-body text-[15px] leading-[20px] text-ink placeholder:text-ink-muted focus:[outline-style:solid] focus:outline-2 focus:outline-ink disabled:opacity-60"
        />
        {draft.trim() || file ? (
          <button
            type="submit"
            disabled={sending}
            aria-label={sending ? 'Sending' : 'Send'}
            // Tapping Send must not take focus from the field.
            onMouseDown={(e) => e.preventDefault()}
            className={roundBtn}
          >
            <PaperPlaneRight size={20} weight="bold" aria-hidden />
          </button>
        ) : (
          <button type="button" onClick={() => void startRecording()} disabled={sending} aria-label="Record a voice note" className={roundBtn}>
            <Microphone size={20} weight="bold" aria-hidden />
          </button>
        )}
      </div>

      <Sheet open={sheet} onClose={() => setSheet(false)} title={sheetTitle}>
        <div className="flex flex-wrap gap-ds-3 pb-ds-2">
          {extras.map((x) =>
            tile(x.label, x.icon, () => {
              setSheet(false);
              x.onPick();
            }, x.accent)
          )}
          {tile('Photo', <ImageIcon size={22} weight="bold" aria-hidden />, () => photoInput.current?.click())}
          {tile('Camera', <Camera size={22} weight="bold" aria-hidden />, () => cameraInput.current?.click())}
          {tile('Document', <FileText size={22} weight="bold" aria-hidden />, () => docInput.current?.click())}
        </div>
        <p className="m-0 font-body text-[13px] text-ink-muted">
          Photos and PDFs up to 10 MB. Tap the mic for a voice note (up to {Math.round(VOICE_NOTE_MAX_SECONDS / 60)} min).
          {extras.length ? ' Class shares one of your live classes as a card with its price, and any coupon or scholarship.' : ''}
        </p>
      </Sheet>
    </form>
  );
}

/* ─── time ───────────────────────────────────────────── */

const INBOX_TZ = 'America/Port_of_Spain';

/**
 * Row time as in S22-1: "7:14 PM" today, "Thu" this week, "12 Oct" before.
 * (lib/utils/calendar getRelativeTime is for upcoming sessions and answers
 * "Past" for every message, which is what the inbox used to show.)
 */
export function inboxTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  const key = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: INBOX_TZ });
  if (key(d) === key(now)) {
    return d.toLocaleTimeString('en-TT', { hour: 'numeric', minute: '2-digit', timeZone: INBOX_TZ });
  }
  if (now.getTime() - d.getTime() < 6 * 86_400_000) {
    return d.toLocaleDateString('en-TT', { weekday: 'short', timeZone: INBOX_TZ });
  }
  return d.toLocaleDateString('en-TT', { day: 'numeric', month: 'short', timeZone: INBOX_TZ });
}
