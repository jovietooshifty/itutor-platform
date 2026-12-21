'use client';

/**
 * Student Messages, new UI — /student/messages and /student/messages/[id].
 *
 * DESIGN: Figma Student UI → "iTutor Messages" (1 Dec 2026): S22-1 inbox
 * (All · Teachers · Unread chips, rows with role labels and the red unread
 * square), S22-9 search, S22-10 nothing yet, S22-2 thread (bubbles, delivery,
 * round composer), S22-12 attach sheet. Drawn from components/messaging/kit,
 * the same parts the tutor and parent screens use. Squads do not exist yet,
 * so there is no Squads chip.
 *
 * LAYOUT. Phone and tablet: the list and a thread are separate views; a thread
 * has a back arrow and its composer is pinned to the bottom through the shell's
 * `bottomBar`. From 1024px: list and thread side by side.
 *
 * URL. Opening a thread rewrites the address to /student/messages/<id> with
 * history.replaceState, so a refresh or shared link reopens it.
 *
 * KEPT: unread counts, search, mark-as-read on open, realtime, paged history,
 * photo / PDF / voice attachments, the student↔student request flow, and the
 * §9.4 parent-visibility note (asked of the server, never passed in).
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ChatCircle, MagnifyingGlass, X } from '@phosphor-icons/react';
import { Button } from '@/components/ui';
import { useProfile } from '@/lib/hooks/useProfile';
import { nonStudentRedirect } from '@/lib/routing/nonStudentRedirect';
import {
  acceptConversationRequest,
  declineConversationRequest,
  getConversations,
  getConversationWithStatus,
  getMessagePage,
  markMessagesAsRead,
  sendMessage,
  subscribeToMessages,
  type ConversationWithStatus,
} from '@/lib/services/notificationService';
import type { ConversationWithParticipant, Message } from '@/lib/types/notifications';
import { getDisplayName } from '@/lib/utils/displayName';
import { onLiveMessage } from '@/lib/messaging/live';
import { uploadMessageAttachment } from '@/lib/utils/messageAttachments';
import MessageThread from '@/components/messaging/MessageThread';
import { useChatSafety } from '@/components/messaging/Safety';
import {
  ColourKey,
  Composer,
  FilterChips,
  InboxList,
  InboxRow,
  InboxSearch,
  LoadMoreRows,
  PinnedThreadBar,
  PrivacyNote,
  StateNote,
  ThreadTop,
  inboxTime,
  roleKey,
  useInboxPaging,
  type Outgoing,
} from '@/components/messaging/kit';
import { offerPreview } from '@/lib/messaging/offerLink';
import { compressPhotoSafely } from '@/components/messaging/safePhoto';
import { scrollWindowInstant, useStickToBottom } from '@/components/messaging/useStickToBottom';
import { useWide } from '@/components/parent/v2/useWide';
import StudentV2Shell from './StudentV2Shell';

const LIST_PATH = '/student/messages';

type Conv = ConversationWithParticipant;
type Visibility = { linked: boolean; parentName: string | null; since: string | null };
type Filter = 'all' | 'teachers' | 'unread';

function nameOf(c: Conv | undefined): string {
  return c ? getDisplayName(c.other_participant) : '';
}

function firstName(name: string): string {
  return name.split(' ')[0] || name;
}

function setAddress(path: string) {
  if (typeof window === 'undefined' || window.location.pathname === path) return;
  window.history.replaceState(window.history.state, '', path);
}

function previewOf(c: Conv): string {
  return offerPreview(c.last_message_preview) ?? (c.last_message_preview || 'New message');
}

/**
 * Inbox rows are conversations with at least one message (X12, 13 Dec 2026).
 * Empty ones (a parent link creates one, so does a Message button) still open
 * from where they were started. last_message_at stays null until the first
 * message. A row whose other side is you is never shown.
 */
function listable(c: Conv, me: string | null): boolean {
  if (me && c.other_participant?.id === me) return false;
  return Boolean(c.last_message_at || c.last_message_preview || c.unread_count > 0);
}

/** §9.4 — persistent, no close button, states the date the access starts. */
function parentLine(v: Visibility | null): ReactNode {
  if (!v?.linked) return null;
  return (
    <>
      {v.parentName ?? 'Your parent'} can read this conversation{v.since ? ` from ${v.since} on` : ''}. Anything sent before
      that stays private.
    </>
  );
}

export default function StudentMessagesV2({ initialConversationId }: { initialConversationId?: string }) {
  const router = useRouter();
  const { profile, loading: profileLoading } = useProfile();
  const wide = useWide();
  const me = profile?.id ?? null;

  const [conversations, setConversations] = useState<Conv[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [visibility, setVisibility] = useState<Visibility | null>(null);

  const [openId, setOpenId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [status, setStatus] = useState<ConversationWithStatus | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [requestBusy, setRequestBusy] = useState(false);

  const paneRef = useRef<HTMLDivElement | null>(null);
  const threadReq = useRef(0);

  useEffect(() => {
    if (profileLoading) return;
    if (!profile || profile.role !== 'student') router.push(nonStudentRedirect(profile));
  }, [profile, profileLoading, router]);

  useEffect(() => {
    if (!me) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await getConversations(me);
        if (!cancelled) setConversations(data);
      } catch (err) {
        console.error('Error loading conversations:', err);
        if (!cancelled) setListError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [me]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/messages/parent-visibility', { cache: 'no-store' });
        if (!res.ok) return;
        const json = (await res.json()) as Visibility;
        if (!cancelled) setVisibility(json);
      } catch {
        // Fail silent; the disclosure is also in the parent-invite email.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const openThread = useCallback(
    async (id: string) => {
      if (!me) return;
      const req = ++threadReq.current;
      setOpenId(id);
      setAddress(`${LIST_PATH}/${id}`);
      setThreadLoading(true);
      setThreadError(null);
      setSendError(null);
      setMessages([]);
      setHasMore(false);
      setStatus(null);
      try {
        const [conv, page] = await Promise.all([getConversationWithStatus(id), getMessagePage(id, me)]);
        if (req !== threadReq.current) return;
        if (!conv || (conv.participant_1_id !== me && conv.participant_2_id !== me)) {
          setThreadError('This conversation could not be opened.');
          return;
        }
        setStatus(conv);
        setMessages(page.messages);
        setHasMore(page.hasMore);
        void markMessagesAsRead(id, me);
        setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, unread_count: 0 } : c)));
      } catch {
        if (req === threadReq.current) setThreadError('This conversation could not be opened. Try again.');
      } finally {
        if (req === threadReq.current) setThreadLoading(false);
      }
    },
    [me]
  );

  const deepLinked = useRef(false);
  useEffect(() => {
    if (deepLinked.current || !initialConversationId || loading || !me) return;
    deepLinked.current = true;
    void openThread(initialConversationId);
  }, [initialConversationId, loading, me, openThread]);

  const inboxConvs = useMemo(() => conversations.filter((c) => listable(c, me)), [conversations, me]);

  useEffect(() => {
    if (wide && !openId && !initialConversationId && !loading && inboxConvs.length > 0) {
      void openThread(inboxConvs[0].id);
    }
  }, [wide, openId, initialConversationId, loading, inboxConvs, openThread]);

  const openIdRef = useRef<string | null>(null);
  openIdRef.current = openId;
  const convsRef = useRef<Conv[]>([]);
  convsRef.current = conversations;
  useEffect(() => {
    if (!me) return;
    return onLiveMessage(me, (e) => {
      if (e.audience !== 'participant') return;
      const cid = e.message.conversation_id;
      if (!convsRef.current.some((c) => c.id === cid)) {
        void getConversations(me)
          .then(setConversations)
          .catch(() => {});
        return;
      }
      setConversations((prev) => {
        const next = prev.map((c) =>
          c.id === cid
            ? {
                ...c,
                last_message_at: e.conversation.last_message_at,
                last_message_preview: e.conversation.last_message_preview ?? c.last_message_preview,
                status: e.conversation.status ?? c.status,
                initiated_by_id: e.conversation.initiated_by_id ?? c.initiated_by_id,
                unread_count: openIdRef.current === cid ? 0 : c.unread_count + 1,
              }
            : c
        );
        return [...next].sort((a, b) => (b.last_message_at ?? '').localeCompare(a.last_message_at ?? ''));
      });
    });
  }, [me]);

  useEffect(() => {
    if (!openId || !me) return;
    const sub = subscribeToMessages(openId, (m) => {
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      setConversations((prev) =>
        prev.map((c) =>
          c.id === openId ? { ...c, last_message_at: m.created_at, last_message_preview: m.content || c.last_message_preview } : c
        )
      );
      if (m.sender_id !== me) void markMessagesAsRead(openId, me);
    });
    return () => {
      sub.unsubscribe();
    };
  }, [openId, me]);

  // T19: open at the newest message with no animated scroll; stay pinned to
  // the bottom for new messages only if already there (useStickToBottom).
  const lastMessageId = messages[messages.length - 1]?.id ?? null;
  const stick = useStickToBottom({
    paneRef,
    threadKey: openId,
    ready: !threadLoading,
    lastId: lastMessageId,
    layoutKey: wide,
  });

  const loadOlder = async () => {
    const id = openId;
    const oldest = messages[0];
    if (!id || !me || !oldest || loadingOlder) return;
    stick.unpin();
    setLoadingOlder(true);
    const pane = paneRef.current;
    const fromBottom = pane ? pane.scrollHeight - pane.scrollTop : document.documentElement.scrollHeight - window.scrollY;
    try {
      const page = await getMessagePage(id, me, oldest);
      if (id !== openIdRef.current) return;
      setMessages((prev) => [...page.messages.filter((m) => !prev.some((x) => x.id === m.id)), ...prev]);
      setHasMore(page.hasMore);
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

  const refreshStatus = async (id: string) => {
    const conv = await getConversationWithStatus(id);
    if (conv && id === openIdRef.current) setStatus(conv);
  };

  const deliver = async (text: string, attachment?: Outgoing): Promise<boolean> => {
    if (!openId || !me || sending) return false;
    const id = openId;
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
      setConversations((prev) => {
        const next = prev.map((c) => (c.id === id ? { ...c, last_message_at: row.created_at, last_message_preview: preview } : c));
        return [...next].sort((a, b) => (b.last_message_at ?? '').localeCompare(a.last_message_at ?? ''));
      });
      await refreshStatus(id);
      return true;
    } catch (e) {
      setSendError(e instanceof Error && e.message ? e.message : 'Failed · Tap send to retry.');
      return false;
    } finally {
      setSending(false);
    }
  };

  const answerRequest = async (accept: boolean) => {
    if (!openId || !me) return;
    setRequestBusy(true);
    setSendError(null);
    try {
      if (accept) await acceptConversationRequest(openId, me);
      else await declineConversationRequest(openId, me);
      await refreshStatus(openId);
    } catch (e) {
      setSendError(e instanceof Error && e.message ? e.message : 'That did not work. Try again.');
    } finally {
      setRequestBusy(false);
    }
  };

  const backToList = () => {
    threadReq.current++;
    setOpenId(null);
    setMessages([]);
    setStatus(null);
    setThreadError(null);
    setAddress(LIST_PATH);
  };

  const counts = useMemo(
    () => ({
      all: inboxConvs.length,
      teachers: inboxConvs.filter((c) => roleKey(c.other_participant?.role) === 'tutor').length,
      unread: inboxConvs.filter((c) => c.unread_count > 0).length,
    }),
    [inboxConvs]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inboxConvs.filter((c) => {
      if (filter === 'teachers' && roleKey(c.other_participant?.role) !== 'tutor') return false;
      if (filter === 'unread' && !(c.unread_count > 0)) return false;
      if (!q) return true;
      return nameOf(c).toLowerCase().includes(q) || (c.last_message_preview || '').toLowerCase().includes(q);
    });
  }, [inboxConvs, query, filter]);
  // X8: a long inbox renders 30 rows at a time.
  const paging = useInboxPaging(filtered, `${filter}|${query.trim()}`);

  const openConv = conversations.find((c) => c.id === openId);
  const otherName = nameOf(openConv) || 'them';
  const otherRoleRaw = status ? (status.participant_1_id === me ? status.participant_2_role : status.participant_1_role) : null;
  const otherRole = openConv?.other_participant?.role ?? otherRoleRaw ?? null;
  const otherId = (openConv?.other_participant?.id as string | undefined) ?? null;
  const safety = useChatSafety({
    conversationId: openId,
    other: {
      id: otherId,
      name: otherName,
      role: otherRole,
      avatar: openConv?.other_participant?.avatar_url,
      sub: roleKey(otherRole) === 'tutor' ? 'Teacher' : roleKey(otherRole) === 'student' ? 'Student' : null,
      profileHref: otherId && roleKey(otherRole) === 'tutor' ? `/tutors/${otherId}` : null,
    },
    whoCanSee: visibility?.linked
      ? `You, ${otherName} and ${visibility.parentName ?? 'your parent'}. iTutor's safety team only looks if something is reported.`
      : `Only you and ${otherName}. iTutor's safety team only looks if something is reported.`,
  });

  const isStudentPair =
    status?.status === 'PENDING' &&
    (status.participant_1_role ?? '').toLowerCase() === 'student' &&
    (status.participant_2_role ?? '').toLowerCase() === 'student';
  const amInitiator = status?.initiated_by_id === me;
  const showAccept = isStudentPair && !amInitiator;
  const showWaiting = isStudentPair && amInitiator;
  const declined = status?.status === 'DECLINED';
  const canChat = !threadError && !threadLoading && status !== null && (status.status == null || status.status === 'ACCEPTED');

  const threadOnly = !wide && openId !== null;

  // Swipe right from the left edge closes the open chat and returns to the
  // inbox (MobileViewportGuard fires this; unhandled, it goes back a page).
  const swipeBackOn = threadOnly;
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

  /* ---------- pieces ---------- */

  const inboxHead = (
    <div className="flex items-center justify-between gap-ds-3">
      <h1 className="ds-page-title m-0">Messages</h1>
      <button
        type="button"
        onClick={() => {
          setSearching((s) => !s);
          setQuery('');
        }}
        aria-label={searching ? 'Close search' : 'Search messages'}
        aria-expanded={searching}
        className="flex h-11 w-11 items-center justify-center rounded-ds-full border-0 bg-transparent text-ink cursor-pointer hover:bg-surface-sunken"
      >
        {searching ? <X size={22} weight="bold" aria-hidden /> : <MagnifyingGlass size={22} weight="bold" aria-hidden />}
      </button>
    </div>
  );

  const chips = (
    <FilterChips<Filter>
      value={filter}
      onChange={setFilter}
      options={[
        { id: 'all', label: 'All' },
        { id: 'teachers', label: 'Teachers' },
        { id: 'unread', label: 'Unread', count: counts.unread || null },
      ]}
    />
  );

  const rows =
    filtered.length === 0 ? (
      <p className="px-ds-1 py-ds-4 font-body text-[14px] text-ink-muted">
        {query.trim()
          ? `No messages match “${query.trim()}”.`
          : filter === 'unread'
            ? 'You’re all caught up.'
            : 'No conversations here yet.'}
      </p>
    ) : (
      <>
        <div data-tour="message-list">
        <InboxList>
          {paging.visible.map((c) => (
            <InboxRow
              key={c.id}
              name={nameOf(c)}
              role={c.other_participant?.role}
              avatar={c.other_participant?.avatar_url}
              preview={previewOf(c)}
              time={inboxTime(c.last_message_at)}
              unread={c.unread_count}
              active={wide && c.id === openId}
              onClick={() => void openThread(c.id)}
            />
          ))}
        </InboxList>
        </div>
        <LoadMoreRows remaining={paging.remaining} onMore={paging.more} />
      </>
    );

  const noConversations = (
    <StateNote
      icon={<ChatCircle size={34} weight="bold" aria-hidden />}
      title="No messages yet"
      body="Chats show up here when you enrol in a class or message a teacher."
      action={
        <div className="mt-ds-4 flex w-full max-w-[360px] flex-col gap-ds-2">
          <Button variant="primary" onClick={() => router.push('/student/find-tutors')}>
            Explore classes
          </Button>
          <Button variant="outline" onClick={() => router.push('/student/find-tutors?tab=tutors')}>
            Find a teacher
          </Button>
        </div>
      }
    />
  );

  const bubbles = (
    <>
      {threadLoading ? (
        <div className="flex flex-col gap-ds-2" aria-busy>
          <div className="h-12 w-3/5 animate-pulse rounded-[12px] bg-surface-sunken" />
          <div className="ml-auto h-12 w-1/2 animate-pulse rounded-[12px] bg-surface-sunken" />
          <div className="h-12 w-2/5 animate-pulse rounded-[12px] bg-surface-sunken" />
        </div>
      ) : threadError ? (
        <StateNote icon={<ChatCircle size={30} weight="bold" aria-hidden />} title="Can’t open this chat" body={threadError} />
      ) : (
        <div className="flex flex-col gap-ds-3">
          {parentLine(visibility) ? <PrivacyNote>{parentLine(visibility)}</PrivacyNote> : null}
          {messages.length === 0 ? (
            <p className="m-0 py-ds-6 text-center font-body text-[14px] text-ink-muted">Say hello to {firstName(otherName)}.</p>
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
                  viewerRole="student"
                  personOf={() => ({ name: otherName, role: otherRole, avatar: openConv?.other_participant?.avatar_url })}
                  onReport={safety.reportMessage}
                />
              </div>
            </>
          )}
        </div>
      )}
    </>
  );

  const composer = !openId ? null : showAccept ? (
    <div className="flex flex-col gap-ds-2 p-ds-3">
      <p className="m-0 font-body text-[14px] text-ink">{firstName(otherName)} wants to message you. Accept to start chatting.</p>
      <div className="flex gap-ds-2">
        <Button size="sm" variant="primary" disabled={requestBusy} onClick={() => void answerRequest(true)}>
          Accept
        </Button>
        <Button size="sm" variant="outline" disabled={requestBusy} onClick={() => void answerRequest(false)}>
          Decline
        </Button>
      </div>
    </div>
  ) : showWaiting ? (
    <p className="m-0 p-ds-3 text-center font-body text-[14px] font-extrabold text-ink-muted">
      Waiting for {firstName(otherName)} to accept your message request.
    </p>
  ) : declined ? (
    <p className="m-0 p-ds-3 text-center font-body text-[14px] font-extrabold text-ink-muted">This message request was declined.</p>
  ) : !canChat ? null : safety.isBlocked ? (
    safety.note
  ) : (
    <Composer
      key={openId}
      inputId="student-message-draft"
      placeholder={`Message ${firstName(otherName)}`}
      sending={sending}
      onSend={deliver}
      onError={setSendError}
      sheetTitle={`Share with ${firstName(otherName)}`}
    />
  );

  const sendErrorLine = sendError ? (
    <p role="alert" className="m-0 px-ds-3 pt-ds-2 text-right font-body text-[13px] font-extrabold text-danger">
      {sendError}
    </p>
  ) : null;

  const subLine = roleKey(otherRole) === 'tutor' ? 'Teacher' : roleKey(otherRole) === 'student' ? 'Student' : otherRole;

  const threadHeader = openConv ? (
    <ThreadTop
      name={otherName}
      sub={subLine}
      avatar={openConv.other_participant?.avatar_url}
      role={otherRole}
      onBack={threadOnly ? backToList : undefined}
      // A teacher's name and photo open their profile.
      profileHref={otherId && roleKey(otherRole) === 'tutor' ? `/tutors/${otherId}` : null}
      right={safety.infoButton}
    />
  ) : null;

  /* ---------- layouts ---------- */

  const listSkeleton = (
    <div className="flex flex-col gap-ds-2" aria-busy>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-[72px] animate-pulse rounded-ds-card bg-surface-sunken" />
      ))}
    </div>
  );

  const inbox = (
    <div className="flex min-h-0 min-w-0 flex-col gap-ds-3">
      {searching ? <InboxSearch value={query} onChange={setQuery} /> : chips}
      {/* X7: the colour key for the roles in this view. */}
      <ColourKey roles={filtered.map((c) => c.other_participant?.role)} />
      <div className={wide ? 'min-h-0 flex-1 overflow-y-auto pr-[2px]' : ''}>{rows}</div>
    </div>
  );

  let body: ReactNode;
  if (profileLoading || !profile || loading) {
    body = listSkeleton;
  } else if (listError) {
    body = <StateNote icon={<ChatCircle size={30} weight="bold" aria-hidden />} title="Messages didn’t load" body="Check your connection and refresh the page." />;
  } else if (threadOnly) {
    // T20: the header is pinned to the top; the shell's top bar is off here.
    body = (
      <div className="flex min-w-0 flex-col gap-ds-4">
        {threadHeader ? <PinnedThreadBar>{threadHeader}</PinnedThreadBar> : null}
        <div className="min-w-0">{bubbles}</div>
      </div>
    );
  } else if (inboxConvs.length === 0 && !openId) {
    body = (
      <div className="flex flex-col gap-ds-4">
        <h1 className="ds-page-title m-0">Messages</h1>
        {noConversations}
      </div>
    );
  } else if (wide) {
    body = (
      <div className="flex flex-col gap-ds-4">
        {inboxHead}
        <div className="grid h-[calc(100dvh-230px)] min-h-[520px] grid-cols-[minmax(0,360px)_minmax(0,1fr)] gap-ds-5">
          {inbox}
          <section
            aria-label={openConv ? `Conversation with ${otherName}` : 'Conversation'}
            className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-ds-card bw-hair border-border bg-surface-card"
          >
            {openId ? (
              <>
                <div className="bw-b-hair border-line-soft px-ds-card py-ds-3">{threadHeader ?? <div className="h-10" />}</div>
                <div ref={paneRef} className="min-h-0 flex-1 overflow-y-auto bg-surface-page p-ds-card">
                  {bubbles}
                </div>
                {sendErrorLine}
                {composer ? <div className="bw-t-hair border-line-soft bg-surface-card">{composer}</div> : null}
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center">
                <StateNote icon={<ChatCircle size={30} weight="bold" aria-hidden />} title="Pick a chat" body="Choose someone on the left to read and reply." />
              </div>
            )}
          </section>
        </div>
      </div>
    );
  } else {
    body = (
      <div className="flex min-w-0 flex-col gap-ds-3">
        {inboxHead}
        {inbox}
      </div>
    );
  }

  const bottomBar =
    threadOnly && (composer || sendError) ? (
      <div className="bw-t-hair border-line-soft bg-surface-card pb-[env(safe-area-inset-bottom)]">
        {sendErrorLine}
        {composer}
      </div>
    ) : undefined;

  return (
    <StudentV2Shell width="wide" title="Messages" nav={!threadOnly} header={!threadOnly} bottomBar={bottomBar}>
      {body}
      {safety.sheets}
    </StudentV2Shell>
  );
}
