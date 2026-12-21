'use client';

/**
 * Blocking and reporting in a chat (migration 304), shared by the student,
 * tutor and parent Messages screens.
 *
 *   ConversationInfoSheet  Figma MS07: who this is, who can see the chat,
 *                          "Report a problem", "Block <name>" / "Unblock".
 *   ReportSheet            Figma S22-6: four reasons, an optional note, an
 *                          "Also block" box, red "Send report". "iTutor's
 *                          safety team reviews reports. <name> won't know who
 *                          reported."
 *   BlockedNote            in the thread while you have blocked them.
 *   useBlocks              the signed-in user's blocked ids, block / unblock.
 *
 * Blocking stops new messages both ways. It does not delete the chat, cancel a
 * class or refund a payment, and the blocked person is not told.
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { DotsThreeVertical, Eye, Flag, Prohibit, ProhibitInset, UserCircle } from '@phosphor-icons/react';
import { Sheet } from '@/components/parent/v2/Sheet';
import { cn } from '@/lib/utils';
import { REPORT_REASONS, type ReportReason } from '@/lib/messaging/safety';
import { ChatAvatar } from '@/components/messaging/kit';

const DANGER = '#b8401f';

/* ─── data ─────────────────────────────────────────────── */

export function useBlocks(enabled: boolean) {
  const [blocked, setBlocked] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch('/api/messages/blocks', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!cancelled && j?.blocked) setBlocked(new Set((j.blocked as Array<{ id: string }>).map((b) => b.id)));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const setBlock = useCallback(async (userId: string, on: boolean): Promise<string | null> => {
    const res = await fetch('/api/messages/blocks', {
      method: on ? 'POST' : 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    }).catch(() => null);
    if (!res || !res.ok) {
      const j = res ? await res.json().catch(() => ({})) : {};
      return (j as { error?: string }).error ?? 'That did not work. Try again.';
    }
    setBlocked((prev) => {
      const next = new Set(prev);
      if (on) next.add(userId);
      else next.delete(userId);
      return next;
    });
    return null;
  }, []);

  const markBlocked = useCallback((userId: string) => {
    setBlocked((prev) => new Set(prev).add(userId));
  }, []);

  return { blocked, setBlock, markBlocked };
}

/* ─── pieces ───────────────────────────────────────────── */

function Row({
  icon,
  title,
  sub,
  danger,
  onClick,
  href,
}: {
  icon: ReactNode;
  title: string;
  sub?: string;
  danger?: boolean;
  onClick?: () => void;
  href?: string;
}) {
  const inner = (
    <>
      <span
        className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-ds-sm', danger ? 'text-white' : 'bg-surface-sunken text-ink')}
        style={danger ? { background: '#e8613a' } : undefined}
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="font-body text-[15px] font-extrabold" style={danger ? { color: DANGER } : undefined}>
          {title}
        </span>
        {sub ? <span className="font-body text-[13px] text-ink-muted">{sub}</span> : null}
      </span>
    </>
  );
  const cls =
    'flex w-full items-center gap-ds-3 border-0 bg-transparent px-ds-3 py-ds-3 text-left text-ink no-underline cursor-pointer [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[var(--ds-hover-surface)]';
  if (href) {
    return (
      <li>
        <Link href={href} className={cls}>
          {inner}
        </Link>
      </li>
    );
  }
  return (
    <li>
      {onClick ? (
        <button type="button" onClick={onClick} className={cls}>
          {inner}
        </button>
      ) : (
        <div className={cn(cls, 'cursor-default')}>{inner}</div>
      )}
    </li>
  );
}

function Group({ children }: { children: ReactNode }) {
  return (
    <ul className="m-0 list-none divide-y divide-line-soft overflow-hidden rounded-ds-card bw-hair border-border bg-surface-card p-0">
      {children}
    </ul>
  );
}

/* ─── conversation info (MS07) ─────────────────────────── */

export function ConversationInfoSheet({
  open,
  onClose,
  name,
  role,
  avatar,
  sub,
  profileHref,
  whoCanSee,
  blocked,
  canBlock = true,
  onReport,
  onBlockChange,
}: {
  open: boolean;
  onClose: () => void;
  name: string;
  role?: string | null;
  avatar?: string | null;
  sub?: string | null;
  profileHref?: string | null;
  whoCanSee: string;
  blocked: boolean;
  canBlock?: boolean;
  onReport: () => void;
  /** Resolves to an error message, or null when it worked. */
  onBlockChange: (on: boolean) => Promise<string | null>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = name.split(' ')[0] || name;

  useEffect(() => {
    if (!open) {
      setConfirming(false);
      setError(null);
    }
  }, [open]);

  const toggle = async (on: boolean) => {
    setBusy(true);
    setError(null);
    const err = await onBlockChange(on);
    setBusy(false);
    if (err) setError(err);
    else {
      setConfirming(false);
      onClose();
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Conversation">
      <div className="flex flex-col gap-ds-4 pb-ds-2">
        <div className="flex flex-col items-center gap-ds-2 text-center">
          <ChatAvatar name={name} src={avatar} role={role} size={72} />
          <p className="m-0 font-display text-[22px] font-extrabold text-ink">{name}</p>
          {sub ? <p className="m-0 font-body text-[14px] text-ink-muted">{sub}</p> : null}
        </div>

        {confirming ? (
          <div className="flex flex-col gap-ds-3 rounded-ds-card bw-hair border-border bg-surface-card p-ds-4">
            <p className="m-0 font-display text-[18px] font-extrabold text-ink">Block {first}?</p>
            <p className="m-0 font-body text-[14px] text-ink">
              Neither of you will be able to send messages in this chat. {first} isn’t told. Past messages stay, and it
              doesn’t cancel a class or refund a payment. You can unblock any time.
            </p>
            {error ? <p role="alert" className="m-0 font-body text-[13px] font-extrabold text-danger">{error}</p> : null}
            <div className="flex flex-col gap-ds-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void toggle(true)}
                className="h-12 rounded-ds-sm border-0 font-body text-[16px] font-extrabold text-white cursor-pointer disabled:opacity-60"
                style={{ background: DANGER }}
              >
                {busy ? 'Blocking…' : `Block ${first}`}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="h-12 rounded-ds-sm bw-hair border-ink bg-surface-card font-body text-[16px] font-extrabold text-ink cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <>
            {profileHref ? (
              <Group>
                <Row href={profileHref} icon={<UserCircle size={20} weight="bold" aria-hidden />} title="View profile" />
              </Group>
            ) : null}
            <Group>
              <Row icon={<Eye size={20} weight="bold" aria-hidden />} title="Who can see this" sub={whoCanSee} />
            </Group>
            <Group>
              <Row
                danger
                icon={<Flag size={20} weight="bold" aria-hidden />}
                title="Report a problem"
                onClick={() => {
                  onClose();
                  onReport();
                }}
              />
              {canBlock ? (
                blocked ? (
                  <Row
                    icon={<ProhibitInset size={20} weight="bold" aria-hidden />}
                    title={busy ? 'Unblocking…' : `Unblock ${first}`}
                    sub="You’ll both be able to message again."
                    onClick={() => void toggle(false)}
                  />
                ) : (
                  <Row
                    danger
                    icon={<Prohibit size={20} weight="bold" aria-hidden />}
                    title={`Block ${name}`}
                    onClick={() => setConfirming(true)}
                  />
                )
              ) : null}
            </Group>
            {error ? <p role="alert" className="m-0 font-body text-[13px] font-extrabold text-danger">{error}</p> : null}
          </>
        )}
      </div>
    </Sheet>
  );
}

/* ─── report (S22-6) ───────────────────────────────────── */

export function ReportSheet({
  open,
  onClose,
  name,
  conversationId,
  messageId,
  canBlock = true,
  onBlocked,
}: {
  open: boolean;
  onClose: () => void;
  name: string;
  conversationId: string | null;
  /** A single message, or null to report the whole conversation. */
  messageId?: string | null;
  canBlock?: boolean;
  onBlocked?: () => void;
}) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<null | { blocked: boolean }>(null);
  const first = name.split(' ')[0] || name;

  useEffect(() => {
    if (open) {
      setReason(null);
      setDetails('');
      setAlsoBlock(false);
      setError(null);
      setDone(null);
    }
  }, [open, messageId]);

  const send = async () => {
    if (!reason || !conversationId) return;
    setBusy(true);
    setError(null);
    const res = await fetch('/api/messages/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId, messageId: messageId ?? null, reason, details, block: alsoBlock }),
    }).catch(() => null);
    const j = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res || !res.ok) {
      setError((j as { error?: string }).error ?? 'The report did not send. Try again.');
      return;
    }
    const blocked = Boolean((j as { blocked?: boolean }).blocked);
    if (blocked) onBlocked?.();
    setDone({ blocked });
  };

  const title = done ? 'Thanks for telling us' : messageId ? `Report ${first}’s message` : `Report ${first}`;

  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {done ? (
        <div className="flex flex-col gap-ds-3 pb-ds-2">
          <p className="m-0 font-body text-[15px] text-ink">
            iTutor’s safety team will review it. {first} won’t know who reported.
            {done.blocked ? ` ${first} is blocked, so neither of you can message in this chat.` : ''}
          </p>
          <p className="m-0 font-body text-[14px] text-ink-muted">If someone is in danger, contact the police first.</p>
          <button
            type="button"
            onClick={onClose}
            className="h-12 rounded-ds-sm bw-bold border-ink bg-brand font-body text-[16px] font-extrabold text-ink cursor-pointer shadow-edge-ink"
          >
            Done
          </button>
        </div>
      ) : (
        <form
          className="flex flex-col gap-ds-3 pb-ds-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <fieldset className="m-0 overflow-hidden rounded-ds-card bw-hair border-border bg-surface-card p-0">
            <legend className="sr-only">Why are you reporting this?</legend>
            {REPORT_REASONS.map((r, i) => (
              <label
                key={r.id}
                className={cn(
                  'flex items-center gap-ds-3 px-ds-3 py-[14px] cursor-pointer',
                  i > 0 && 'bw-t-hair border-line-soft'
                )}
              >
                <input
                  type="radio"
                  name="report-reason"
                  value={r.id}
                  checked={reason === r.id}
                  onChange={() => setReason(r.id)}
                  className="h-5 w-5 accent-[#0d2318]"
                />
                <span className="font-body text-[16px] font-extrabold text-ink">{r.label}</span>
              </label>
            ))}
          </fieldset>
          <label className="flex flex-col gap-ds-1">
            <span className="font-body text-[13px] font-extrabold text-ink">Anything else we should know? (optional)</span>
            <textarea
              value={details}
              maxLength={1000}
              rows={3}
              onChange={(e) => setDetails(e.target.value)}
              className="resize-none rounded-ds-sm bw-hair border-ink bg-surface-card px-ds-3 py-ds-2 font-body text-[15px] text-ink"
            />
          </label>
          {canBlock ? (
            <label className="flex items-center gap-ds-2 font-body text-[15px] text-ink cursor-pointer">
              <input type="checkbox" checked={alsoBlock} onChange={(e) => setAlsoBlock(e.target.checked)} className="h-5 w-5 accent-[#0d2318]" />
              Also block {first}
            </label>
          ) : null}
          <p className="m-0 font-body text-[13px] text-ink-muted">
            iTutor’s safety team reviews reports. {first} won’t know who reported.
          </p>
          {error ? <p role="alert" className="m-0 font-body text-[13px] font-extrabold text-danger">{error}</p> : null}
          <button
            type="submit"
            disabled={!reason || busy || !conversationId}
            className="h-12 rounded-ds-sm border-0 font-body text-[16px] font-extrabold text-white cursor-pointer disabled:opacity-50"
            style={{ background: DANGER, boxShadow: '0 3px 0 #6e2410' }}
          >
            {busy ? 'Sending…' : 'Send report'}
          </button>
        </form>
      )}
    </Sheet>
  );
}

/* ─── thread note ──────────────────────────────────────── */

export function BlockedNote({ name, onUnblock, busy }: { name: string; onUnblock: () => void; busy?: boolean }) {
  const first = name.split(' ')[0] || name;
  return (
    <div className="flex flex-col items-center gap-ds-2 px-ds-3 py-ds-3 text-center">
      <p className="m-0 flex items-center gap-ds-2 font-body text-[14px] font-extrabold text-ink-muted">
        <Prohibit size={16} weight="bold" aria-hidden />
        You blocked {first}. Neither of you can send messages here.
      </p>
      <button
        type="button"
        onClick={onUnblock}
        disabled={busy}
        className="border-0 bg-transparent p-0 font-body text-[14px] font-extrabold text-ink underline underline-offset-2 cursor-pointer disabled:opacity-50"
      >
        {busy ? 'Unblocking…' : `Unblock ${first}`}
      </button>
    </div>
  );
}

/* ─── one hook for a Messages screen ───────────────────── */

export interface ChatOther {
  id: string | null;
  name: string;
  role?: string | null;
  avatar?: string | null;
  sub?: string | null;
  profileHref?: string | null;
}

/**
 * Everything a Messages screen needs for blocking and reporting the person in
 * the open chat: the header button, the two sheets, the per-message report
 * handler, and whether the chat is blocked (hide the composer, show `note`).
 */
export function useChatSafety({
  conversationId,
  other,
  whoCanSee,
}: {
  conversationId: string | null;
  other: ChatOther;
  whoCanSee: string;
}) {
  const { blocked, setBlock, markBlocked } = useBlocks(true);
  const [infoOpen, setInfoOpen] = useState(false);
  const [report, setReport] = useState<null | { messageId: string | null }>(null);
  const [unblocking, setUnblocking] = useState(false);
  const isBlocked = Boolean(other.id && blocked.has(other.id));
  // Staff accounts cannot be blocked (the API refuses too).
  const canBlock = Boolean(other.id) && (other.role ?? '').toLowerCase() !== 'admin';

  useEffect(() => {
    setInfoOpen(false);
    setReport(null);
  }, [conversationId]);

  const infoButton = conversationId ? (
    <button
      type="button"
      onClick={() => setInfoOpen(true)}
      aria-label={`About this conversation with ${other.name}`}
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-ds-full border-0 bg-transparent text-ink cursor-pointer hover:bg-surface-sunken"
    >
      <DotsThreeVertical size={24} weight="bold" aria-hidden />
    </button>
  ) : null;

  const sheets = (
    <>
      <ConversationInfoSheet
        open={infoOpen}
        onClose={() => setInfoOpen(false)}
        name={other.name}
        role={other.role}
        avatar={other.avatar}
        sub={other.sub}
        profileHref={other.profileHref}
        whoCanSee={whoCanSee}
        blocked={isBlocked}
        canBlock={canBlock}
        onReport={() => setReport({ messageId: null })}
        onBlockChange={(on) => (other.id ? setBlock(other.id, on) : Promise.resolve('Try again.'))}
      />
      <ReportSheet
        open={report !== null}
        onClose={() => setReport(null)}
        name={other.name}
        conversationId={conversationId}
        messageId={report?.messageId ?? null}
        canBlock={canBlock && !isBlocked}
        onBlocked={() => other.id && markBlocked(other.id)}
      />
    </>
  );

  const note =
    isBlocked && other.id ? (
      <BlockedNote
        name={other.name}
        busy={unblocking}
        onUnblock={async () => {
          setUnblocking(true);
          await setBlock(other.id as string, false);
          setUnblocking(false);
        }}
      />
    ) : null;

  const reportMessage = useCallback((m: { id: string }) => setReport({ messageId: m.id }), []);

  return { isBlocked, infoButton, sheets, note, reportMessage };
}
