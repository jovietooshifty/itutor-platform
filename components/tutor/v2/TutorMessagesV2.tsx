'use client';

/**
 * Tutor Messages, new UI — /tutor/messages and /tutor/messages/[id].
 * Canvas: m14 (inbox), m16 (chat), d05 (desktop three-pane).
 *
 * Built from StudentMessagesV2 (same parts, same behaviour) so the two read as
 * one app. KEPT FROM THE OLD PAGES (app/tutor/messages*, ConversationView):
 * conversation list with unread counts and search over name + last message;
 * mark-as-read on open; realtime INSERT subscription for the open thread; text,
 * file/image and voice-note attachments; the message-request accept/decline
 * states (they only apply between two students, so a tutor never sees them,
 * but they cost nothing to keep).
 *
 * FROM THE DESIGN, ON REAL DATA (/api/tutor/messages/context):
 * - Filters All / Chats / Enquiries / Needs action. An enquiry is a student or
 *   parent with no class, join request or 1:1 booking with this tutor (a
 *   parent counts through a linked child). "Needs action" = a booking request,
 *   a join request, a failed / overdue / pending payment, or a booking waiting
 *   on a parent.
 * - Status chip per row ("New enquiry", "Payment failed", "Awaiting parent"…).
 * - "About <class>" at the top of a thread started from a class page
 *   (conversations.group_context_id).
 * - Desktop from 1280px: a third pane with who the person is, their classes,
 *   the status and a link to act on it.
 *
 * REDESIGN (1 Dec 2026, Figma Student UI → "iTutor Messages" TM01–TM04):
 * built from components/messaging/kit like the student and parent screens.
 * Chips All · Students · Parents · Unread (the earlier Chats / Enquiries /
 * Needs action filters are replaced; "Needs action" still drives the context
 * pane's link). The attach sheet has the teacher's yellow "Class" tile, which
 * now also carries Coupons & promotions: a live class card, a class coupon, or
 * a scholarship made for this student (components/messaging/OfferPicker).
 * Not built: "Block or report". The design's "Your contact details stay hidden" line is not
 * shipped: nothing in messaging hides contact details today.
 *
 * LAYOUT. Phone and tablet: list and thread are separate views; the thread's
 * composer is pinned through the shell's bottomBar. From 1024px list + thread
 * side by side; from 1280px the context pane joins them. The address follows
 * the open thread with history.replaceState, so a refresh reopens it.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChalkboardTeacher, ChatsCircle, Gift, MagnifyingGlass, X } from '@phosphor-icons/react';
import ChatRewardsPanel from '@/components/messaging/ChatRewardsPanel';
import { Sheet } from '@/components/parent/v2/Sheet';
import { Button } from '@/components/ui';
import { cn } from '@/lib/utils';
import { useProfile } from '@/lib/hooks/useProfile';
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
import { compressPhotoSafely } from '@/components/messaging/safePhoto';
import { scrollWindowInstant, useStickToBottom } from '@/components/messaging/useStickToBottom';
import {
  ChatAvatar,
  ColourKey,
  Composer,
  FilterChips,
  InboxList,
  InboxRow,
  InboxSearch,
  LoadMoreRows,
  PinnedThreadBar,
  ThreadTop,
  inboxTime,
  roleKey,
  useInboxPaging,
  type Outgoing,
} from '@/components/messaging/kit';
import OfferPicker, { offerIntro, type OfferChoice } from '@/components/messaging/OfferPicker';
import { offerLinkFor, offerPreview } from '@/lib/messaging/offerLink';
import { useWide } from '@/components/parent/v2/useWide';
import type { MessageContext, MessagePerson } from '@/lib/tutor/messageContext';
import TutorV2Shell from './TutorV2Shell';

const LIST_PATH = '/tutor/messages';

type Conv = ConversationWithParticipant;
type Filter = 'all' | 'students' | 'parents' | 'unread';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'students', label: 'Students' },
  { id: 'parents', label: 'Parents' },
  { id: 'unread', label: 'Unread' },
];

/** Where the context pane's action link goes for each status. */
const TAG_ACTION: Record<string, { label: string; href: string }> = {
  'Booking request': { label: 'Review booking requests', href: '/tutor/bookings' },
  'Join request': { label: 'Review join requests', href: '/tutor/classes' },
};

function roleLine(p: MessagePerson | undefined): string | null {
  if (!p?.role) return null;
  const role = p.role.charAt(0).toUpperCase() + p.role.slice(1);
  return p.child && p.role === 'parent' ? `${role} · ${p.child}` : role;
}

/**
 * Inbox rows are conversations with at least one message (X12, 13 Dec 2026):
 * an empty thread still opens from a profile or class Message button, it just
 * does not sit in the list saying "No messages yet". last_message_at is null
 * until the first message (migration 291's trigger sets it). A conversation
 * with yourself cannot exist (conversations.different_participants), but a
 * row whose other side is you is dropped anyway rather than shown.
 */
function listable(c: Conv, me: string | null): boolean {
  if (me && c.other_participant?.id === me) return false;
  return Boolean(c.last_message_at || c.last_message_preview || c.unread_count > 0);
}

function nameOf(c: Conv | undefined): string {
  return c ? getDisplayName(c.other_participant) : '';
}

function firstName(name: string): string {
  return name.split(' ')[0] || name;
}

function initialsOf(name: string): string {
  return (
    name
      .split(' ')
      .map((w) => w[0])
      .filter(Boolean)
      .slice(0, 2)
      .join('')
      .toUpperCase() || '?'
  );
}

/** Only render storage URLs we can trust to be a plain https link. */
function safeUrl(url: string | null | undefined): string | null {
  return url && /^https:\/\//i.test(url) ? url : null;
}

/** Keep the browser address in step with the open thread without remounting the page. */
function setAddress(path: string) {
  if (typeof window === 'undefined' || window.location.pathname === path) return;
  window.history.replaceState(window.history.state, '', path);
}

function CenterNote({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-ds-2 px-ds-4 py-ds-8 text-center">
      {icon ? <span className="text-ink-muted">{icon}</span> : null}
      <p className="font-display text-[16px] font-extrabold text-ink">{title}</p>
      {body ? <p className="max-w-[340px] font-body text-[13px] text-ink-muted">{body}</p> : null}
      {action}
    </div>
  );
}


function fmtSecs(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function TutorMessagesV2({ initialConversationId }: { initialConversationId?: string }) {
  const router = useRouter();
  const { profile, loading: profileLoading } = useProfile();
  const wide = useWide();
  const me = profile?.id ?? null;

  const [conversations, setConversations] = useState<Conv[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [context, setContext] = useState<MessageContext | null>(null);

  const [openId, setOpenId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [status, setStatus] = useState<ConversationWithStatus | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  // History is paged (get_messages, migration 294): the latest 50 on open,
  // 50 older each time the user asks for more.
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [requestBusy, setRequestBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const [picker, setPicker] = useState(false);
  const [rewardsOpen, setRewardsOpen] = useState(false);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const threadReq = useRef(0);

  // Tutors only, as the old pages enforced.
  useEffect(() => {
    if (profileLoading) return;
    if (!profile || profile.role !== 'tutor') router.push('/login');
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
        const res = await fetch('/api/tutor/messages/context', { cache: 'no-store' });
        if (!res.ok) return;
        const json = (await res.json()) as { data?: MessageContext };
        if (!cancelled && json.data) setContext(json.data);
      } catch {
        // Fail silent: without context the inbox still works, minus chips,
        // filter counts and the "About" line.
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

  // Deep link (/tutor/messages/<id>) opens that thread once the list is in.
  const deepLinked = useRef(false);
  useEffect(() => {
    if (deepLinked.current || !initialConversationId || loading || !me) return;
    deepLinked.current = true;
    void openThread(initialConversationId);
  }, [initialConversationId, loading, me, openThread]);

  const inbox = useMemo(() => conversations.filter((c) => listable(c, me)), [conversations, me]);

  // From 1024px, open the newest thread so the right pane is not blank (the old
  // page also selected the first conversation).
  useEffect(() => {
    if (wide && !openId && !initialConversationId && !loading && inbox.length > 0) {
      void openThread(inbox[0].id);
    }
  }, [wide, openId, initialConversationId, loading, inbox, openThread]);

  // Live inbox: new messages arrive on this user's own channel
  // (lib/messaging/live) and update the list from the payload — preview, time,
  // unread, order. Only a conversation the list has never seen refetches.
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

  // Realtime: new rows in the open thread.
  useEffect(() => {
    if (!openId || !me) return;
    const sub = subscribeToMessages(openId, (m) => {
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      setConversations((prev) =>
        prev.map((c) =>
          c.id === openId
            ? { ...c, last_message_at: m.created_at, last_message_preview: m.content || c.last_message_preview }
            : c
        )
      );
      if (m.sender_id !== me) void markMessagesAsRead(openId, me);
    });
    return () => {
      sub.unsubscribe();
    };
  }, [openId, me]);

  // T19: a thread opens already at its newest message, no animated scroll.
  // Wide: the thread pane scrolls; phone: the page does. A new message keeps
  // you at the bottom only if you were there; loading older ones never moves
  // you (see loadOlder).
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
        // Photos are shrunk (≤1600 px, WebP/JPEG 80%) before upload, unless
        // shrinking blanked them (safePhoto.ts).
        const blob =
          attachment.kind === 'image' && attachment.blob instanceof File
            ? await compressPhotoSafely(attachment.blob)
            : attachment.blob;
        const up = await uploadMessageAttachment(
          me,
          blob,
          attachment.kind,
          blob instanceof File ? blob.name : undefined
        );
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
      const preview = offerPreview(text) ?? (text || (attachment?.kind === 'voice' ? '🎤 Voice note' : '📎 Attachment'));
      setConversations((prev) => {
        const next = prev.map((c) =>
          c.id === id ? { ...c, last_message_at: row.created_at, last_message_preview: preview } : c
        );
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

  // The "Class" tile: a class card, a class coupon or this student's
  // scholarship, sent as an ordinary message carrying the class link.
  const sendOffer = async (c: OfferChoice): Promise<boolean> => {
    setPicker(false);
    const text = `${offerIntro(c, roleKey(otherRoleRaw) === 'student' ? firstName(otherName) : undefined)}\n${offerLinkFor(c.groupId, c.coupon)}`;
    return deliver(text);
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

  const personOf = useCallback(
    (c: Conv | undefined): MessagePerson | undefined =>
      c?.other_participant?.id ? context?.people[c.other_participant.id] : undefined,
    [context]
  );

  const inFilter = useCallback(
    (c: Conv, f: Filter) => {
      if (f === 'all') return true;
      if (f === 'unread') return c.unread_count > 0;
      const r = roleKey(personOf(c)?.role ?? c.other_participant?.role);
      return f === 'students' ? r === 'student' : r === 'parent';
    },
    [personOf]
  );

  const counts = useMemo(() => {
    const out = {} as Record<Filter, number>;
    for (const f of FILTERS) out[f.id] = inbox.filter((c) => inFilter(c, f.id)).length;
    return out;
  }, [inbox, inFilter]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inbox.filter(
      (c) =>
        inFilter(c, filter) &&
        (!q || nameOf(c).toLowerCase().includes(q) || (c.last_message_preview || '').toLowerCase().includes(q))
    );
  }, [inbox, query, filter, inFilter]);
  const roleOf = useCallback((c: Conv) => personOf(c)?.role ?? c.other_participant?.role ?? null, [personOf]);
  // X8: a long inbox renders 30 rows at a time.
  const paging = useInboxPaging(filtered, `${filter}|${query.trim()}`);

  const openConv = conversations.find((c) => c.id === openId);
  const openPerson = personOf(openConv);
  const otherName = nameOf(openConv) || 'them';
  const otherRole =
    roleLine(openPerson) ??
    (status ? (status.participant_1_id === me ? status.participant_2_role : status.participant_1_role) : null);
  const aboutClass = openId ? context?.about[openId] ?? null : null;
  const otherRoleRaw =
    openConv?.other_participant?.role ??
    (status ? (status.participant_1_id === me ? status.participant_2_role : status.participant_1_role) : null) ??
    null;
  const otherId = openConv?.other_participant?.id ?? null;
  const safety = useChatSafety({
    conversationId: openId,
    other: { id: otherId, name: otherName, role: otherRoleRaw, avatar: openConv?.other_participant?.avatar_url, sub: otherRole },
    whoCanSee:
      roleKey(otherRoleRaw) === 'student'
        ? `You and ${otherName}, plus their parent if one is linked to their account. iTutor's safety team only looks if something is reported.`
        : `Only you and ${otherName}. iTutor's safety team only looks if something is reported.`,
  });

  // Student↔student message requests (same rules as ConversationView).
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
          setSearching((v) => !v);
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

  // X7: chips, then the colour key for the roles in this view, then the list.
  const filterPills = (
    <div className="flex min-w-0 flex-col gap-ds-3">
      {searching ? (
        <InboxSearch value={query} onChange={setQuery} />
      ) : (
        <FilterChips<Filter>
          value={filter}
          onChange={setFilter}
          options={FILTERS.map((f) => ({ ...f, count: f.id === 'unread' ? counts.unread || null : null }))}
        />
      )}
      <ColourKey roles={filtered.map(roleOf)} />
    </div>
  );

  const emptyFilter =
    filter === 'unread'
      ? 'You’re all caught up.'
      : filter === 'students'
        ? 'No chats with students yet.'
        : filter === 'parents'
          ? 'No chats with parents yet.'
          : 'No conversations.';

  const rows =
    filtered.length === 0 ? (
      <p className="px-ds-1 py-ds-4 font-body text-[13px] text-ink-muted">
        {query.trim() ? <>No conversations match “{query.trim()}”.</> : emptyFilter}
      </p>
    ) : (
      <>
        <div data-tour="message-list">
        <InboxList>
          {paging.visible.map((c) => (
            <InboxRow
              key={c.id}
              name={nameOf(c)}
              role={roleOf(c)}
              avatar={c.other_participant?.avatar_url}
              preview={offerPreview(c.last_message_preview) ?? (c.last_message_preview || 'New message')}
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
    <div className="rounded-ds-card bw-hair border-border bg-surface-card">
      <CenterNote
        icon={<ChatsCircle size={36} weight="bold" aria-hidden />}
        title="No messages yet"
        body="When a student or parent messages you, the conversation shows up here. Share a class to get the first one."
        action={
          <Button className="mt-ds-2" variant="primary" onClick={() => router.push('/tutor/classes')}>
            Go to your classes
          </Button>
        }
      />
    </div>
  );

  const bubbles = (
    <>
      {threadLoading ? (
        <div className="flex flex-col gap-ds-2" aria-busy>
          <div className="h-12 w-3/5 animate-pulse rounded-ds-card bg-surface-sunken" />
          <div className="ml-auto h-12 w-1/2 animate-pulse rounded-ds-card bg-surface-sunken" />
          <div className="h-12 w-2/5 animate-pulse rounded-ds-card bg-surface-sunken" />
        </div>
      ) : threadError ? (
        <CenterNote title="Can’t open this conversation" body={threadError} />
      ) : messages.length === 0 ? (
        <CenterNote
          icon={<ChatsCircle size={32} weight="bold" aria-hidden />}
          title="No messages yet"
          body={`Say hello to ${firstName(otherName)}.`}
        />
      ) : (
        <>
        {hasMore ? (
          <div className="mb-ds-3 flex justify-center">
            <Button size="sm" variant="outline" disabled={loadingOlder} onClick={() => void loadOlder()}>
              {loadingOlder ? 'Loading…' : 'Load older messages'}
            </Button>
          </div>
        ) : null}
        <div ref={stick.contentRef}>
        <MessageThread
          messages={messages}
          isMine={(m) => m.sender_id === me}
          viewerRole="tutor"
          offerForStudent={roleKey(otherRoleRaw) === 'student' ? otherId : null}
          personOf={() => ({ name: otherName, role: otherRoleRaw, avatar: openConv?.other_participant?.avatar_url })}
          onReport={safety.reportMessage}
        />
        </div>
        </>
      )}
    </>
  );

  const composer = !openId ? null : showAccept ? (
    <div className="flex flex-col gap-ds-2 p-ds-3">
      <p className="font-body text-[14px] text-ink">
        {firstName(otherName)} wants to message you. Accept to start chatting.
      </p>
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
    <p className="p-ds-3 font-body text-[14px] text-ink-muted">
      Waiting for {firstName(otherName)} to accept your message request.
    </p>
  ) : declined ? (
    <p className="p-ds-3 font-body text-[14px] text-ink-muted">This message request was declined.</p>
  ) : !canChat ? null : safety.isBlocked ? (
    safety.note
  ) : (
    <Composer
      key={openId}
      inputId="tutor-message-draft"
      placeholder={`Message ${firstName(otherName)}`}
      sending={sending}
      onSend={deliver}
      onError={setSendError}
      sheetTitle={`Share with ${firstName(otherName)}`}
      extras={[
        {
          id: 'class',
          label: 'Class',
          accent: true,
          icon: <ChalkboardTeacher size={22} weight="bold" aria-hidden />,
          onPick: () => setPicker(true),
        },
      ]}
    />
  );

  const sendErrorLine = sendError ? (
    <p role="alert" className="px-ds-3 pt-ds-2 font-body text-[13px] font-extrabold text-danger">
      {sendError}
    </p>
  ) : null;

  // Coupons & scholarships for the student in this chat (ChatRewardsPanel).
  const rewardsFor = openConv && openId && otherId && roleKey(otherRoleRaw) === 'student' ? otherId : null;
  const rewardsPanel =
    rewardsFor && openId ? (
      <ChatRewardsPanel
        key={openId}
        studentId={rewardsFor}
        studentName={otherName}
        conversationId={openId}
        onSend={sendOffer}
        disabled={!canChat || safety.isBlocked}
      />
    ) : null;

  const threadHeader = openConv ? (
    <ThreadTop
      name={otherName}
      sub={otherRole}
      avatar={openConv.other_participant?.avatar_url}
      role={otherRoleRaw}
      onBack={threadOnly ? backToList : undefined}
      right={
        <>
          {rewardsFor ? (
            <button
              type="button"
              onClick={() => setRewardsOpen(true)}
              aria-label={`Coupons and scholarships for ${otherName}`}
              className="ds-press flex h-10 w-10 shrink-0 select-none items-center justify-center rounded-ds-full border-0 bg-transparent text-ink [touch-action:manipulation] cursor-pointer xl:hidden"
            >
              <Gift size={22} weight="bold" aria-hidden />
            </button>
          ) : null}
          {safety.infoButton}
        </>
      }
    />
  ) : null;

  // m16: "About <class>" when the thread was started from a class page, and a
  // plain note when this is someone's first contact.
  const aboutNote =
    openConv && (aboutClass || openPerson?.enquiry) ? (
      <div className="rounded-ds-sm bg-surface-sunken px-ds-3 py-ds-2 font-body text-[13px] leading-[18px] text-ink">
        {aboutClass ? (
          <p>
            <span className="text-ink-muted">About </span>
            <span className="font-extrabold">{aboutClass}</span>
          </p>
        ) : null}
        {openPerson?.enquiry ? (
          <p className="text-ink-muted">Not in any of your classes or bookings yet.</p>
        ) : null}
      </div>
    ) : null;

  // d05 right pane (from 1280px): who this is and what, if anything, is pending.
  const tagAction = openPerson?.tag ? TAG_ACTION[openPerson.tag.label] : undefined;
  const contextPane = openConv ? (
    <aside
      aria-label={`About ${otherName}`}
      className="hidden min-h-0 min-w-0 flex-col gap-ds-4 overflow-y-auto rounded-ds-card bw-hair border-border bg-surface-card p-ds-card xl:flex"
    >
      <div className="flex flex-col items-center gap-ds-2 text-center">
        <ChatAvatar name={otherName} src={openConv.other_participant?.avatar_url} role={otherRoleRaw} size={64} />
        <div className="min-w-0">
          <p className="font-display text-[17px] font-extrabold text-ink [overflow-wrap:anywhere]">{otherName}</p>
          {otherRole ? <p className="font-body text-[13px] capitalize text-ink-muted">{otherRole}</p> : null}
        </div>
      </div>
      <dl className="flex flex-col gap-ds-3 bw-t-hair border-line-soft pt-ds-4 font-body text-[14px]">
        <div className="flex flex-col gap-[2px]">
          <dt className="text-[12px] font-extrabold uppercase tracking-[0.04em] text-ink-muted">
            {openPerson && openPerson.classes.length > 1 ? 'Classes' : 'Class'}
          </dt>
          <dd className="text-ink">
            {openPerson?.classes.length ? (
              openPerson.classes.map((n) => (
                <span key={n} className="block [overflow-wrap:anywhere]">
                  {n}
                </span>
              ))
            ) : (
              <span className="text-ink-muted">{context ? 'None yet' : '—'}</span>
            )}
          </dd>
        </div>
      </dl>
      {tagAction ? (
        <Link
          href={tagAction.href}
          className="ds-link self-start font-body text-[14px] font-extrabold text-ink underline underline-offset-2"
        >
          {tagAction.label}
        </Link>
      ) : null}
      {rewardsFor ? <div className="bw-t-hair border-line-soft pt-ds-4">{rewardsPanel}</div> : null}
      <p className="mt-auto rounded-ds-card bg-surface-sunken p-ds-3 font-body text-[13px] leading-[18px] text-ink-muted">
        Keep bookings and payments on iTutor.
      </p>
    </aside>
  ) : null;

  /* ---------- layouts ---------- */

  const listSkeleton = (
    <div className="flex flex-col gap-ds-2" aria-busy>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-[72px] animate-pulse rounded-ds-card bg-surface-sunken" />
      ))}
    </div>
  );

  const listError_ = (
    <div className="rounded-ds-card bw-hair border-border bg-surface-card">
      <CenterNote title="Messages didn’t load" body="Check your connection and refresh the page." />
    </div>
  );

  let body: ReactNode;
  if (profileLoading || !profile || loading) {
    body = listSkeleton;
  } else if (listError) {
    body = listError_;
  } else if (threadOnly) {
    // Phone / tablet thread. The header is pinned to the top (T20; the shell's
    // own top bar is off here) and the composer lives in the shell's bottomBar.
    body = (
      <div className="flex min-w-0 flex-col gap-ds-4">
        {threadHeader ? <PinnedThreadBar>{threadHeader}</PinnedThreadBar> : null}
        {aboutNote}
        <div className="min-w-0">{bubbles}</div>
      </div>
    );
  } else if (inbox.length === 0 && !openId) {
    body = (
      <div className="flex flex-col gap-ds-4">
        <h1 className="ds-page-title">Messages</h1>
        {noConversations}
      </div>
    );
  } else if (wide) {
    body = (
      <div className="flex flex-col gap-ds-4">
        {inboxHead}
        <div className="grid h-[calc(100dvh-230px)] min-h-[520px] grid-cols-[minmax(0,340px)_minmax(0,1fr)] gap-ds-5 xl:grid-cols-[minmax(0,300px)_minmax(0,1fr)_minmax(0,340px)]">
          <div className="flex min-h-0 min-w-0 flex-col gap-ds-3">
            {filterPills}
            <div className="min-h-0 flex-1 overflow-y-auto pb-ds-2 pr-[2px]">{rows}</div>
          </div>
          <section
            aria-label={openConv ? `Conversation with ${otherName}` : 'Conversation'}
            className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-ds-card bw-hair border-border bg-surface-card"
          >
            {openId ? (
              <>
                <div className="bw-b-hair border-line-soft px-ds-card py-ds-3">
                  {threadHeader ?? <div className="h-10" />}
                </div>
                <div ref={paneRef} className="flex min-h-0 flex-1 flex-col gap-ds-3 overflow-y-auto bg-surface-page p-ds-card">
                  {aboutNote}
                  <div className="min-w-0">{bubbles}</div>
                </div>
                {sendErrorLine}
                {composer ? <div className="bw-t-hair border-line-soft bg-surface-card">{composer}</div> : null}
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center">
                <CenterNote
                  icon={<ChatsCircle size={36} weight="bold" aria-hidden />}
                  title="Pick a conversation"
                  body="Choose someone on the left to read and reply."
                />
              </div>
            )}
          </section>
          {contextPane ?? <div className="hidden xl:block" />}
        </div>
      </div>
    );
  } else {
    body = (
      <div className="flex min-w-0 flex-col gap-ds-4">
        {inboxHead}
        {filterPills}
        {rows}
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
    <TutorV2Shell width="wide" title="Messages" nav={!threadOnly} header={!threadOnly} bottomBar={bottomBar}>
      {body}
      {safety.sheets}
      <Sheet open={rewardsOpen && Boolean(rewardsPanel)} onClose={() => setRewardsOpen(false)} title={`For ${firstName(otherName)}`}>
        <div className="pb-ds-2">{rewardsPanel}</div>
      </Sheet>
      <OfferPicker
        open={picker}
        onClose={() => setPicker(false)}
        onPick={(c) => void sendOffer(c)}
        forStudentId={roleKey(otherRoleRaw) === 'student' ? otherId : null}
      />
    </TutorV2Shell>
  );
}
