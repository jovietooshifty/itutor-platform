'use client';

/**
 * The message list inside an open chat, shared by every new-UI messages
 * screen (student, tutor, parent, and the parent's read-only view of a child's
 * thread with a tutor).
 *
 * Figma "iTutor Messages", Every state at a glance → Bubbles (1 Dec 2026):
 * - mine are dark green (ink) on the right, white text;
 * - others are white on the left with the name above the bubble and the
 *   avatar carrying the role badge (colour key, 13 Dec 2026: green circle
 *   student, navy square parent, yellow diamond teacher);
 * - a centred day divider ("TODAY") with rules either side;
 * - delivery under my newest message: "Delivered", then "Read";
 * - a message carrying a class link (lib/messaging/offerLink) renders as a
 *   live class / offer card (S18-1) instead of the raw link.
 * - with onReport, tapping someone else's bubble shows "Report message"
 *   (S22-6).
 *
 * Runs: consecutive messages from one person within 5 minutes sit close
 * together and only the first shows the name, only the last the avatar.
 * Timestamps are in Trinidad time (AST), as everywhere else.
 */

import { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Flag } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import MessageAttachment, { type AttachmentMessage } from '@/components/messaging/MessageAttachment';
import OfferCard from '@/components/messaging/OfferCard';
import { ChatAvatar } from '@/components/messaging/kit';
import { parseOfferLink } from '@/lib/messaging/offerLink';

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
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    timeZone: TZ,
  });
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-TT', { hour: 'numeric', minute: '2-digit', timeZone: TZ });
}

export type ThreadMessage = AttachmentMessage & {
  sender_id: string;
  content: string | null;
  created_at: string;
  is_read?: boolean;
};

export interface ThreadPerson {
  name: string;
  role?: string | null;
  avatar?: string | null;
}

export default function MessageThread({
  messages,
  isMine,
  otherTone = 'card',
  metaPrefix,
  personOf,
  viewerRole,
  offerForStudent,
  showDelivery = true,
  onReport,
}: {
  messages: ThreadMessage[];
  /** Which side a message sits on (right = "mine"). */
  isMine: (m: ThreadMessage) => boolean;
  /** Background of the other person's bubbles. */
  otherTone?: 'card' | 'sunken';
  /** Text before the time under a run, e.g. the sender's name in a read-only view. */
  metaPrefix?: (m: ThreadMessage) => ReactNode;
  /** Who sent a message that is not mine: name, role label and avatar. */
  personOf?: (m: ThreadMessage) => ThreadPerson | null;
  /** The reader's role, for class / offer card buttons. */
  viewerRole?: string | null;
  /** A tutor reading a student's chat: price cards for that student. */
  offerForStudent?: string | null;
  showDelivery?: boolean;
  /** Report someone else's message; tapping their bubble offers it. */
  onReport?: (m: ThreadMessage) => void;
}) {
  const [actionFor, setActionFor] = useState<string | null>(null);
  // Delivery shows once, under my newest message.
  let lastMineId: string | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (isMine(messages[i])) {
      lastMineId = messages[i].id;
      break;
    }
  }

  return (
    <ol className="m-0 flex list-none flex-col p-0">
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
        const person = !mine && personOf ? personOf(m) : null;
        const offer = parseOfferLink(m.content);
        const text = offer ? offer.text : m.content;
        const hasBubble = Boolean(text) || Boolean(m.has_attachment || m.attachment_path || m.attachment_url);

        return (
          <li key={m.id} className="flex flex-col">
            {newDay ? (
              <div className={cn('flex items-center gap-ds-3', i === 0 ? 'mb-ds-3' : 'my-ds-4')} role="separator">
                <span className="h-px flex-1 bg-border" aria-hidden />
                <span className="font-body text-[12px] font-extrabold uppercase tracking-[0.08em] text-ink-muted">
                  {dayLabel(m.created_at)}
                </span>
                <span className="h-px flex-1 bg-border" aria-hidden />
              </div>
            ) : null}
            {person && !sameRunAsPrev ? (
              <p className={cn('m-0 mb-[4px] flex items-center gap-[6px] pl-[42px]', newDay ? '' : 'mt-ds-3')}>
                {/* The role is the badge on the avatar (colour key, 13 Dec 2026). */}
                <span className="min-w-0 truncate font-body text-[13px] font-extrabold text-ink">{person.name}</span>
              </p>
            ) : null}
            <div
              className={cn(
                'flex items-end gap-ds-2',
                mine ? 'justify-end' : 'justify-start',
                newDay || (person && !sameRunAsPrev) ? '' : sameRunAsPrev ? 'mt-[4px]' : 'mt-ds-3'
              )}
            >
              {person ? (
                endsRun ? (
                  <ChatAvatar name={person.name} src={person.avatar} role={person.role} size={34} badge />
                ) : (
                  <span className="w-[34px] shrink-0" aria-hidden />
                )
              ) : null}
              <div className={cn('flex min-w-0 max-w-[82%] flex-col gap-[6px]', mine ? 'items-end' : 'items-start')}>
                {hasBubble ? (
                  <div
                    {...(onReport && !mine
                      ? {
                          role: 'button',
                          tabIndex: 0,
                          'aria-expanded': actionFor === m.id,
                          'aria-label': 'Message options',
                          onClick: (e: MouseEvent<HTMLDivElement>) => {
                            if ((e.target as HTMLElement).closest('a,button,audio,video')) return;
                            setActionFor((cur) => (cur === m.id ? null : m.id));
                          },
                          onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setActionFor((cur) => (cur === m.id ? null : m.id));
                            }
                          },
                        }
                      : {})}
                    className={cn(
                      'flex min-w-0 max-w-full flex-col gap-ds-2 rounded-[12px] px-[14px] py-[10px] font-body text-[15px] leading-[21px]',
                      onReport && !mine && 'cursor-pointer',
                      mine
                        ? 'bg-ink text-white'
                        : cn('bw-hair border-border text-ink', otherTone === 'sunken' ? 'bg-surface-sunken' : 'bg-surface-card')
                    )}
                  >
                    <MessageAttachment m={m} />
                    {text ? <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p> : null}
                  </div>
                ) : null}
                {onReport && !mine && actionFor === m.id ? (
                  <button
                    type="button"
                    onClick={() => {
                      setActionFor(null);
                      onReport(m);
                    }}
                    className="inline-flex items-center gap-[6px] rounded-ds-full bw-hair border-border bg-surface-card px-ds-3 py-[6px] font-body text-[13px] font-extrabold cursor-pointer"
                    style={{ color: '#b8401f' }}
                  >
                    <Flag size={14} weight="bold" aria-hidden />
                    Report message
                  </button>
                ) : null}
                {offer ? (
                  <OfferCard
                    groupId={offer.groupId}
                    coupon={offer.coupon}
                    viewerRole={viewerRole}
                    forStudent={offerForStudent}
                    mine={mine}
                    sentAt={m.created_at}
                  />
                ) : null}
                {endsRun ? (
                  <p className="m-0 px-[2px] font-body text-[12px] text-ink-muted">
                    {metaPrefix ? (
                      <>
                        {metaPrefix(m)}
                        {' · '}
                      </>
                    ) : null}
                    <time dateTime={m.created_at}>{timeLabel(m.created_at)}</time>
                    {showDelivery && mine && m.id === lastMineId ? <> · {m.is_read ? 'Read' : 'Delivered'}</> : null}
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
