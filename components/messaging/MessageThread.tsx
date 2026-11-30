'use client';

/**
 * The message list inside an open chat, shared by every new-UI messages
 * screen (student, tutor, parent, and the parent's read-only view of a child's
 * thread with a tutor).
 *
 * Grouped like a modern chat (owner, 30 Nov 2026: "make new message ui"):
 * - a day divider ("Today", "Yesterday", "Mon 1 Aug") where the day changes;
 * - consecutive messages from the same person within 5 minutes form a run:
 *   they sit close together, only the run's last bubble gets the tail corner,
 *   and the time is shown ONCE, under the run;
 * - a bubble is never stamped with a date: the divider above already says it.
 *
 * Timestamps are shown in Trinidad time (AST), as everywhere else.
 */

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import MessageAttachment, { type AttachmentMessage } from '@/components/messaging/MessageAttachment';

const TZ = 'America/Port_of_Spain';
const RUN_GAP_MS = 5 * 60 * 1000;

function dayKey(iso: string): string {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
}

function dayLabel(iso: string): string {
  const key = dayKey(iso);
  const now = new Date();
  const today = now.toLocaleDateString('en-CA', { timeZone: TZ });
  const yesterday = new Date(now.getTime() - 86_400_000).toLocaleDateString('en-CA', { timeZone: TZ });
  if (key === today) return 'Today';
  if (key === yesterday) return 'Yesterday';
  const d = new Date(iso);
  const sameYear =
    d.toLocaleDateString('en-CA', { timeZone: TZ, year: 'numeric' }) ===
    now.toLocaleDateString('en-CA', { timeZone: TZ, year: 'numeric' });
  return d.toLocaleDateString('en-TT', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    timeZone: TZ,
  });
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-TT', { hour: 'numeric', minute: '2-digit', timeZone: TZ });
}

export type ThreadMessage = AttachmentMessage & { sender_id: string; content: string | null; created_at: string };

export default function MessageThread({
  messages,
  isMine,
  otherTone = 'card',
  metaPrefix,
}: {
  messages: ThreadMessage[];
  /** Which side a message sits on (right = "mine"). */
  isMine: (m: ThreadMessage) => boolean;
  /** Background of the other person's bubbles. */
  otherTone?: 'card' | 'sunken';
  /** Text before the time under a run, e.g. the sender's name in a read-only view. */
  metaPrefix?: (m: ThreadMessage) => ReactNode;
}) {
  return (
    <ol className="flex flex-col">
      {messages.map((m, i) => {
        const prev = messages[i - 1];
        const next = messages[i + 1];
        const mine = isMine(m);
        const newDay = !prev || dayKey(prev.created_at) !== dayKey(m.created_at);
        const sameRunAsPrev =
          !newDay &&
          !!prev &&
          prev.sender_id === m.sender_id &&
          new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() <= RUN_GAP_MS;
        const endsRun =
          !next ||
          next.sender_id !== m.sender_id ||
          dayKey(next.created_at) !== dayKey(m.created_at) ||
          new Date(next.created_at).getTime() - new Date(m.created_at).getTime() > RUN_GAP_MS;

        return (
          <li key={m.id} className="flex flex-col">
            {newDay ? (
              <div className={cn('flex justify-center', i === 0 ? 'mb-ds-3' : 'my-ds-3')} role="separator">
                <span className="rounded-ds-full bg-surface-sunken px-ds-3 py-[3px] font-body text-[12px] font-extrabold text-ink-muted">
                  {dayLabel(m.created_at)}
                </span>
              </div>
            ) : null}
            <div
              className={cn(
                'flex',
                mine ? 'justify-end' : 'justify-start',
                newDay ? '' : sameRunAsPrev ? 'mt-[3px]' : 'mt-ds-3'
              )}
            >
              <div className={cn('flex min-w-0 max-w-[82%] flex-col', mine ? 'items-end' : 'items-start')}>
                <div
                  className={cn(
                    'flex min-w-0 max-w-full flex-col gap-ds-2 rounded-ds-card px-ds-3 py-ds-2 font-body text-[14px] leading-[20px] text-ink',
                    mine
                      ? cn('bg-brand', endsRun && 'rounded-br-ds-sm')
                      : cn(
                          'bw-hair border-border',
                          otherTone === 'sunken' ? 'bg-surface-sunken' : 'bg-surface-card',
                          endsRun && 'rounded-bl-ds-sm'
                        )
                  )}
                >
                  <MessageAttachment m={m} />
                  {m.content ? <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{m.content}</p> : null}
                </div>
                {endsRun ? (
                  <p className="m-0 mt-[3px] px-[2px] font-body text-[12px] text-ink-muted">
                    {metaPrefix ? (
                      <>
                        {metaPrefix(m)}
                        {' · '}
                      </>
                    ) : null}
                    <time dateTime={m.created_at}>{timeLabel(m.created_at)}</time>
                  </p>
                ) : null}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
