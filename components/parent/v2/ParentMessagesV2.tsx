'use client';

/**
 * Messages, new UI — the parent's OWN thread with each tutor who teaches one of
 * their children (decision 19 / decision 24: separate from the child's thread,
 * which the parent reads read-only on the child page).
 *
 * DESIGN: Figma Student UI → "iTutor Messages" P13-1 (parent messages panel:
 * teacher rows with the TEACHER label, last message, time, unread square, and
 * the "these are your own chats" note) and P13-2 (parent and teacher thread).
 * Built from components/messaging/kit, the parts the student and tutor screens
 * use. Offer and class cards a teacher sends open the parent's checkout.
 *
 * NAVIGATION. Messages lives under Account, so the list's back link goes to
 * Settings. On a phone a thread replaces the list, with a back arrow to it.
 * From lg up the list and the thread sit side by side.
 *
 * WHO A PARENT CAN MESSAGE. Any tutor (owner, 30 Nov 2026). The list is the
 * tutors who teach one of their children, then every other tutor they already
 * have a conversation with (/api/parent/tutors `tutors` + `contacts`), ordered
 * by the newest message. A deep link (?tutor=) opens that tutor's thread.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChatCircle, LockSimple } from '@phosphor-icons/react';
import { useProfile } from '@/lib/hooks/useProfile';
import {
  getConversations,
  getMessagePage,
  getOrCreateConversation,
  markMessagesAsRead,
  sendMessage,
  subscribeToMessages,
} from '@/lib/services/notificationService';
import type { ConversationWithParticipant, Message } from '@/lib/types/notifications';
import { Button } from '@/components/ui';
import { DsIcon } from '@/components/ui/icons';
import MessageThread from '@/components/messaging/MessageThread';
import { useChatSafety } from '@/components/messaging/Safety';
import {
  ColourKey,
  Composer,
  FilterChips,
  InboxList,
  InboxRow,
  LoadMoreRows,
  PinnedThreadBar,
  PrivacyNote,
  StateNote,
  ThreadTop,
  inboxTime,
  useInboxPaging,
  type Outgoing,
} from '@/components/messaging/kit';
import { offerPreview } from '@/lib/messaging/offerLink';
import { onLiveMessage } from '@/lib/messaging/live';
import { compressPhotoSafely } from '@/components/messaging/safePhoto';
import { scrollWindowInstant, useStickToBottom } from '@/components/messaging/useStickToBottom';
import { uploadMessageAttachment } from '@/lib/utils/messageAttachments';
import ParentV2Shell from './ParentV2Shell';
import { parentInitials } from './initials';
import { EmptyCard } from './DetailScreen';
import { useWide } from './useWide';

type Tutor = {
  id: string;
  name: string;
  avatar: string | null;
  verified: boolean;
  teaches: string[];
  via: string;
};

type Filter = 'all' | 'unread';

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** "Liam", "Liam and Ava", "Liam, Ava and Kai". */
function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The children this tutor teaches, by first name (P9). Empty for a tutor who teaches none of them. */
function childrenOf(t: Tutor): string[] {
  return [...new Set(t.teaches.map(firstName).filter((n) => n && n.toLowerCase() !== 'your'))];
}

/** "About Liam" under the tutor's name, or how the parent knows them. */
function aboutLine(t: Tutor): string {
  const kids = childrenOf(t);
  return kids.length > 0 ? `About ${joinNames(kids)}` : t.via;
}

function BackLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="ds-link flex items-center gap-ds-2 self-start border-0 bg-transparent p-0 font-display text-[16px] font-extrabold text-ink cursor-pointer focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink"
    >
      <span className="rotate-180">
        <DsIcon name="chevron" size={20} />
      </span>
      {label}
    </button>
  );
}

export default function ParentMessagesV2() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { profile } = useProfile();
  const wide = useWide();
  const me = profile?.id ?? null;
  const [tutors, setTutors] = useState<Tutor[]>([]);
  const [inbox, setInbox] = useState<ConversationWithParticipant[]>([]);
  const [loading, setLoading] = useState(true);
  const [openTutor, setOpenTutor] = useState<Tutor | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [unreachable, setUnreachable] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const paneRef = useRef<HTMLDivElement | null>(null);

  const deepLinkTutor = searchParams.get('tutor');

  useEffect(() => {
    (async () => {
      try {
        const [res, conv] = await Promise.all([
          fetch(`/api/parent/tutors${deepLinkTutor ? `?tutor=${encodeURIComponent(deepLinkTutor)}` : ''}`, { cache: 'no-store' }),
          getConversations('').catch(() => [] as ConversationWithParticipant[]),
        ]);
        const j = res.ok ? await res.json() : {};
        const connected: Tutor[] = [...(j.tutors ?? []), ...(j.contacts ?? [])];
        const extra: Tutor[] = conv
          .filter((c) => c.other_participant?.role === 'tutor' && !connected.some((t) => t.id === c.other_participant.id))
          .map((c) => ({
            id: c.other_participant.id as string,
            name: c.other_participant.display_name || c.other_participant.full_name || 'Tutor',
            avatar: c.other_participant.avatar_url ?? null,
            verified: false,
            teaches: [],
            via: 'Your conversation',
          }));
        setInbox(conv);
        setTutors([...connected, ...extra]);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- first load only
  }, []);

  const convOf = useCallback((tutorId: string) => inbox.find((c) => c.other_participant?.id === tutorId), [inbox]);

  // Newest conversation first; tutors never written to keep their order after.
  const ordered = useMemo(
    () =>
      [...tutors].sort((a, b) =>
        (convOf(b.id)?.last_message_at ?? '').localeCompare(convOf(a.id)?.last_message_at ?? '')
      ),
    [tutors, convOf]
  );

  const openThread = useCallback(
    async (tutor: Tutor) => {
      if (!me) return;
      setOpenTutor(tutor);
      setThreadLoading(true);
      setThreadError(null);
      setSendError(null);
      setMessages([]);
      setHasMore(false);
      setConversationId(null);
      try {
        // Created on first open: a parent who never writes to a tutor should
        // not accumulate empty conversations... beyond the one they opened.
        const convId = await getOrCreateConversation(me, tutor.id);
        setConversationId(convId);
        const page = await getMessagePage(convId, me);
        setMessages(page.messages);
        setHasMore(page.hasMore);
        void markMessagesAsRead(convId, me);
        setInbox((prev) => prev.map((c) => (c.id === convId ? { ...c, unread_count: 0 } : c)));
      } catch {
        setThreadError('This conversation could not be opened. Try again.');
      } finally {
        setThreadLoading(false);
      }
    },
    [me]
  );

  const deepLinked = useRef(false);
  useEffect(() => {
    if (deepLinked.current || !deepLinkTutor || loading || !me) return;
    deepLinked.current = true;
    const match = tutors.find((t) => t.id === deepLinkTutor);
    if (match) void openThread(match);
    else setUnreachable(deepLinkTutor);
  }, [deepLinkTutor, tutors, loading, me, openThread]);

  useEffect(() => {
    if (wide && !openTutor && !deepLinkTutor && ordered.length > 0 && me) void openThread(ordered[0]);
  }, [wide, openTutor, deepLinkTutor, ordered, me, openThread]);

  // Live inbox: previews, times and unread squares follow new messages.
  const openConvRef = useRef<string | null>(null);
  openConvRef.current = conversationId;
  useEffect(() => {
    if (!me) return;
    return onLiveMessage(me, (e) => {
      if (e.audience !== 'participant') return;
      const cid = e.message.conversation_id;
      setInbox((prev) =>
        prev.some((c) => c.id === cid)
          ? prev.map((c) =>
              c.id === cid
                ? {
                    ...c,
                    last_message_at: e.conversation.last_message_at,
                    last_message_preview: e.conversation.last_message_preview ?? c.last_message_preview,
                    unread_count: openConvRef.current === cid ? 0 : c.unread_count + 1,
                  }
                : c
            )
          : prev
      );
    });
  }, [me]);

  useEffect(() => {
    if (!conversationId || !me) return;
    const sub = subscribeToMessages(conversationId, (m) => {
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      if (m.sender_id !== me) void markMessagesAsRead(conversationId, me);
    });
    return () => sub.unsubscribe();
  }, [conversationId, me]);

  // T19: open at the newest message with no animated scroll; stay pinned to
  // the bottom for new messages only if already there (useStickToBottom).
  const lastMessageId = messages[messages.length - 1]?.id ?? null;
  const stick = useStickToBottom({
    paneRef,
    threadKey: openTutor ? openTutor.id : null,
    ready: !threadLoading,
    lastId: lastMessageId,
    layoutKey: wide,
  });

  const loadOlder = async () => {
    const oldest = messages[0];
    if (!conversationId || !me || !oldest || loadingOlder) return;
    stick.unpin();
    setLoadingOlder(true);
    const pane = paneRef.current;
    const fromBottom = pane ? pane.scrollHeight - pane.scrollTop : document.documentElement.scrollHeight - window.scrollY;
    try {
      const page = await getMessagePage(conversationId, me, oldest);
      setMessages((prev) => [...page.messages.filter((m) => !prev.some((x) => x.id === m.id)), ...prev]);
      setHasMore(page.hasMore);
      // Keep the reader on the message they were reading.
      requestAnimationFrame(() => {
        if (pane) pane.scrollTop = pane.scrollHeight - fromBottom;
        else scrollWindowInstant(document.documentElement.scrollHeight - fromBottom);
      });
    } catch {
      setThreadError('Older messages did not load. Try again.');
    } finally {
      setLoadingOlder(false);
    }
  };

  const deliver = async (text: string, attachment?: Outgoing): Promise<boolean> => {
    if (!conversationId || !me || sending) return false;
    const id = conversationId;
    setSending(true);
    setSendError(null);
    stick.pin();
    try {
      let opts: Parameters<typeof sendMessage>[3];
      if (attachment) {
        const blob =
          attachment.kind === 'image' && attachment.blob instanceof File ? await compressPhotoSafely(attachment.blob) : attachment.blob;
        const up = await uploadMessageAttachment(me, blob, attachment.kind, blob instanceof File ? blob.name : undefined);
        opts = {
          attachmentPath: up.path,
          attachmentType: attachment.kind,
          attachmentName: up.name,
          attachmentMime: up.mime,
          attachmentSize: up.size,
        };
      }
      const row = await sendMessage(id, me, text, opts);
      setMessages((prev) => (prev.some((x) => x.id === row.id) ? prev : [...prev, row]));
      const preview = text || (attachment?.kind === 'voice' ? '🎤 Voice note' : '📎 Attachment');
      setInbox((prev) =>
        prev.some((c) => c.id === id)
          ? prev.map((c) => (c.id === id ? { ...c, last_message_at: row.created_at, last_message_preview: preview } : c))
          : prev
      );
      return true;
    } catch (e) {
      setSendError(e instanceof Error && e.message ? e.message : 'Failed · Tap send to retry.');
      return false;
    } finally {
      setSending(false);
    }
  };

  const backToList = () => {
    setOpenTutor(null);
    setConversationId(null);
    setMessages([]);
    if (deepLinkTutor) router.replace('/parent/messages');
  };

  const showThreadOnly = !wide && openTutor !== null;

  // Swipe right from the left edge closes the open chat and returns to the
  // inbox (MobileViewportGuard fires this; unhandled, it goes back a page).
  const swipeBackOn = showThreadOnly;
  useEffect(() => {
    if (!swipeBackOn) return;
    const onSwipe = (e: Event) => {
      e.preventDefault();
      backToList();
    };
    window.addEventListener('app:swipe-back', onSwipe);
    return () => window.removeEventListener('app:swipe-back', onSwipe);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [swipeBackOn]);
  // P9: say who can see this chat by naming the tutor in full, and which
  // child cannot, so a tutor and a child who share a first name never blur.
  const openKids = openTutor ? childrenOf(openTutor) : [];
  const childCant = openKids.length > 0 ? `${joinNames(openKids)} can’t.` : 'Your child can’t.';
  const tutorName = openTutor?.name ?? 'this teacher';
  const safety = useChatSafety({
    conversationId,
    other: {
      id: openTutor?.id ?? null,
      name: tutorName,
      role: 'tutor',
      avatar: openTutor?.avatar,
      sub: openTutor ? aboutLine(openTutor) : null,
      profileHref: openTutor ? `/parent/tutors/${openTutor.id}` : null,
    },
    whoCanSee: `Only you and ${tutorName} can see this chat. ${childCant} iTutor's safety team only looks if something is reported.`,
  });
  const first = openTutor ? firstName(openTutor.name) : '';

  const unreadCount = useMemo(() => ordered.filter((t) => (convOf(t.id)?.unread_count ?? 0) > 0).length, [ordered, convOf]);
  const shown = useMemo(
    () => (filter === 'unread' ? ordered.filter((t) => (convOf(t.id)?.unread_count ?? 0) > 0) : ordered),
    [ordered, filter, convOf]
  );
  // X8: a long list renders 30 rows at a time.
  const paging = useInboxPaging(shown, filter);

  const list = (
    <div className="flex min-w-0 flex-col gap-ds-3">
      {unreachable ? (
        <EmptyCard
          title="This conversation can’t be opened"
          body="That link does not lead to a tutor. Open the tutor’s profile and press Message there."
        />
      ) : null}
      {tutors.length === 0 ? (
        <StateNote
          icon={<ChatCircle size={34} weight="bold" aria-hidden />}
          title="No messages yet"
          body="Press Message on a teacher’s profile or a class page to ask them anything. Teachers who teach your children show up here too."
          action={
            <Button className="mt-ds-3" variant="primary" onClick={() => router.push('/parent/classes')}>
              Explore classes
            </Button>
          }
        />
      ) : (
        <>
          <FilterChips<Filter>
            value={filter}
            onChange={setFilter}
            options={[
              { id: 'all', label: 'All' },
              { id: 'unread', label: 'Unread', count: unreadCount || null },
            ]}
          />
          {/* X7: only teachers appear in a parent's own inbox. */}
          <ColourKey roles={shown.length > 0 ? ['tutor'] : []} />
          {shown.length === 0 ? (
            <p className="m-0 px-ds-1 py-ds-4 font-body text-[14px] text-ink-muted">You’re all caught up.</p>
          ) : (
            <InboxList>
              {paging.visible.map((t) => {
                const c = convOf(t.id);
                const kids = childrenOf(t);
                return (
                  <InboxRow
                    key={t.id}
                    name={t.name}
                    role="tutor"
                    avatar={t.avatar}
                    // P9: which child this conversation is about.
                    sub={kids.length > 0 ? `About ${joinNames(kids)}` : null}
                    preview={offerPreview(c?.last_message_preview) ?? (c?.last_message_preview || (kids.length > 0 ? 'Say hello' : t.via))}
                    time={inboxTime(c?.last_message_at)}
                    unread={c?.unread_count ?? 0}
                    active={wide && openTutor?.id === t.id}
                    onClick={() => {
                      setUnreachable(null);
                      void openThread(t);
                    }}
                  />
                );
              })}
            </InboxList>
          )}
          <LoadMoreRows remaining={paging.remaining} onMore={paging.more} />
        </>
      )}
      {tutors.length > 0 ? (
        <p
          role="note"
          className="m-0 flex items-start gap-ds-2 rounded-ds-sm bg-[#e3e9f2] px-ds-3 py-ds-2 font-body text-[13px] leading-[18px] text-ink"
        >
          <LockSimple size={15} weight="bold" aria-hidden className="mt-[1px] shrink-0" />
          These are your own chats with teachers. Your children’s chats are on their pages, to read only.
        </p>
      ) : null}
    </div>
  );

  const composer = openTutor && conversationId && safety.isBlocked ? (
    safety.note
  ) : openTutor && conversationId ? (
    <Composer
      key={conversationId}
      inputId="parent-message-draft"
      placeholder={`Message ${first}`}
      sending={sending}
      onSend={deliver}
      onError={setSendError}
      sheetTitle={`Share with ${first}`}
    />
  ) : null;

  const sendErrorLine = sendError ? (
    <p role="alert" className="m-0 px-ds-3 pt-ds-2 text-right font-body text-[13px] font-extrabold text-danger">
      {sendError}
    </p>
  ) : null;

  const thread = openTutor ? (
    <div
      className={
        wide
          ? 'flex h-[calc(100dvh-260px)] min-h-[480px] min-w-0 flex-col overflow-hidden rounded-ds-card bw-hair border-border bg-surface-card'
          : 'flex min-w-0 flex-col gap-ds-4'
      }
    >
      {(() => {
        // P10: no separate Profile button; the photo and name open the
        // tutor's profile (the parent tutor route, as elsewhere in parent v2).
        const top = (
          <ThreadTop
            name={openTutor.name}
            sub={aboutLine(openTutor)}
            avatar={openTutor.avatar}
            role="tutor"
            onBack={wide ? undefined : backToList}
            profileHref={`/parent/tutors/${openTutor.id}`}
            right={safety.infoButton}
          />
        );
        return wide ? <div className="bw-b-hair border-line-soft px-ds-card py-ds-3">{top}</div> : <PinnedThreadBar>{top}</PinnedThreadBar>;
      })()}

      <div
        ref={wide ? paneRef : undefined}
        className={wide ? 'flex min-h-0 flex-1 flex-col gap-ds-2 overflow-y-auto bg-surface-page p-ds-card' : 'flex flex-col gap-ds-2'}
      >
        <PrivacyNote>
          Only you and {tutorName} can see this chat. {childCant}
        </PrivacyNote>
        {threadLoading ? (
          <div className="h-[72px] animate-pulse rounded-[12px] bg-surface-sunken" aria-busy />
        ) : threadError ? (
          <p role="alert" className="m-0 font-body text-[13px] font-extrabold text-danger">
            {threadError}
          </p>
        ) : messages.length === 0 ? (
          <p className="m-0 py-ds-8 text-center font-body text-[14px] text-ink-muted">Say hello to {first}.</p>
        ) : (
          <>
            {hasMore ? (
              <div className="flex justify-center">
                <Button size="sm" variant="outline" disabled={loadingOlder} onClick={() => void loadOlder()}>
                  {loadingOlder ? 'Loading…' : 'Load older messages'}
                </Button>
              </div>
            ) : null}
            <div ref={stick.contentRef}>
              <MessageThread
                messages={messages}
                isMine={(m) => m.sender_id === me}
                viewerRole="parent"
                personOf={() => ({ name: openTutor.name, role: 'tutor', avatar: openTutor.avatar })}
                onReport={safety.reportMessage}
              />
            </div>
          </>
        )}
      </div>

      {wide ? (
        <>
          {sendErrorLine}
          {composer ? <div className="bw-t-hair border-line-soft bg-surface-card">{composer}</div> : null}
        </>
      ) : null}
    </div>
  ) : wide ? (
    <EmptyCard title="Pick a teacher" body="Choose a conversation on the left." />
  ) : null;

  const bottomBar =
    showThreadOnly && (composer || sendError) ? (
      <div className="bw-t-hair border-line-soft bg-surface-card pb-[env(safe-area-inset-bottom)]">
        {sendErrorLine}
        {composer}
      </div>
    ) : undefined;

  return (
    // No tab bar here at all (Messages sits under Account, reached from
    // Settings); a phone thread also drops the top bar so its own header can
    // pin to the top (T20).
    <ParentV2Shell
      initials={parentInitials(profile)}
      nav={false}
      header={!showThreadOnly}
      width="wide"
      title="Messages"
      bottomBar={bottomBar}
    >
      <div className="flex flex-col gap-ds-4">
        {!showThreadOnly ? <BackLink label="Settings" onClick={() => router.push('/parent/settings')} /> : null}
        {!showThreadOnly ? <h1 className="ds-page-title m-0">Messages</h1> : null}

        {loading ? (
          <div className="flex flex-col gap-ds-2" aria-busy>
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-[72px] animate-pulse rounded-ds-card bg-surface-sunken" />
            ))}
          </div>
        ) : wide ? (
          <div className="grid grid-cols-[minmax(0,360px)_minmax(0,1fr)] items-start gap-ds-5">
            {list}
            {thread}
          </div>
        ) : showThreadOnly ? (
          thread
        ) : (
          list
        )}
      </div>
      {safety.sheets}
    </ParentV2Shell>
  );
}
