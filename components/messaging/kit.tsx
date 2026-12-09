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
      className="inline-flex h-[20px] min-w-[20px] shrink-0 items-center justify-center rounded-[4px] bg-accent-orange px-[5px] font-body text-[11px] font-extrabold tabular-nums text-white"
    >
      {n > 9 ? '9+' : n}
    </span>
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

export function ChatAvatar({
  name,
  src,
  role,
  size = 44,
}: {
  name: string;
  src?: string | null;
  role?: string | null;
  size?: number;
}) {
  const k = roleKey(role);
  const safe = src && /^https:\/\//i.test(src) ? src : null;
  return (
    <span
      aria-hidden
      style={{
        width: size,
        height: size,
        ...(k === 'parent' && !safe ? { background: PARENT_NAVY } : null),
      }}
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden font-body font-extrabold',
        size >= 40 ? 'rounded-[10px] text-[13px]' : 'rounded-[8px] text-[11px]',
        safe
          ? 'bg-surface-sunken'
          : k === 'student'
            ? 'bg-brand text-ink'
            : k === 'parent'
              ? 'text-white'
              : k === 'support'
                ? 'bg-ink text-brand'
                : 'bg-ink text-white'
      )}
    >
      {safe ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={safe} alt="" className="h-full w-full object-cover" />
      ) : (
        initialsOf(name)
      )}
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
              on ? 'bg-ink text-white' : 'bg-surface-sunken text-ink'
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
        <ChatAvatar name={name} src={avatar} role={role} />
        <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
          <span className="flex min-w-0 items-center gap-[6px]">
            <span className="min-w-0 truncate font-display text-[16px] font-extrabold text-ink">{name}</span>
            <RoleLabel role={role} />
            {readOnly ? <RoleLabel readOnly /> : null}
          </span>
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

/* ─── thread ─────────────────────────────────────────── */

export function ThreadTop({
  name,
  sub,
  avatar,
  role,
  onBack,
  backLabel = 'Back to Messages',
  right,
}: {
  name: string;
  sub?: ReactNode;
  avatar?: string | null;
  role?: string | null;
  onBack?: () => void;
  backLabel?: string;
  right?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-ds-3">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          aria-label={backLabel}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-ds-full border-0 bg-transparent text-ink cursor-pointer hover:bg-surface-sunken"
        >
          <ArrowLeft size={22} weight="bold" aria-hidden />
        </button>
      ) : null}
      <ChatAvatar name={name} src={avatar} role={role} size={40} />
      <div className="min-w-0 flex-1">
        <p className="m-0 flex min-w-0 items-center gap-[6px]">
          <span className="truncate font-display text-[17px] font-extrabold text-ink">{name}</span>
        </p>
        {sub ? <p className="m-0 truncate font-body text-[13px] text-ink-muted">{sub}</p> : null}
      </div>
      {right}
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
