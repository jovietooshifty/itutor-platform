import { supabase } from '@/lib/supabase/client';
import { notifyConversationRead, onLiveMessage } from '@/lib/messaging/live';
import type {
  Notification, 
  Message, 
  Conversation,
  MessageWithSender,
  ConversationWithParticipant,
  ConversationStatus
} from '@/lib/types/notifications';

// ==================== NOTIFICATIONS ====================

/**
 * Get all notifications for a user
 */
export async function getNotifications(
  userId: string,
  unreadOnly: boolean = false
): Promise<Notification[]> {
  let query = supabase
    .from('notifications')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (unreadOnly) {
    query = query.eq('is_read', false);
  }

  const { data, error } = await query;

  if (error) {
    console.warn('Notifications unavailable:', error.message, error.code, error.details);
    return [];
  }

  return data as Notification[];
}

/**
 * Get count of unread notifications
 */
export async function getUnreadNotificationCount(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from('notifications')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('is_read', false);

  if (error) {
    console.warn('Unread notification count unavailable:', error.message, error.code, error.details);
    return 0;
  }

  return count || 0;
}

/**
 * Mark a notification as read
 */
export async function markNotificationAsRead(notificationId: string): Promise<void> {
  const { error } = await supabase
    .from('notifications')
    .update({ is_read: true })
    .eq('id', notificationId);

  if (error) {
    console.error('Error marking notification as read:', error);
    throw error;
  }
}

/**
 * Mark all notifications as read for a user
 */
export async function markAllNotificationsAsRead(userId: string): Promise<void> {
  const { error } = await supabase
    .from('notifications')
    .update({ is_read: true })
    .eq('user_id', userId)
    .eq('is_read', false);

  if (error) {
    console.error('Error marking all notifications as read:', error);
    throw error;
  }
}

/**
 * Subscribe to real-time notifications
 */
export function subscribeToNotifications(
  userId: string,
  callback: (notification: Notification) => void
) {
  return supabase
    .channel(`notifications:${userId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'notifications',
        filter: `user_id=eq.${userId}`
      },
      (payload) => {
        callback(payload.new as Notification);
      }
    )
    .subscribe();
}

// ==================== CONVERSATIONS ====================

/**
 * Get or create a conversation between two users
 */
export async function getOrCreateConversation(
  _currentUserId: string,
  otherUserId: string,
  groupContextId?: string | null
): Promise<string> {
  // get_or_create_conversation (migration 292) acts as the signed-in user,
  // reuses a thread in either participant order, and refuses pairs the
  // messaging rules do not allow. The first argument is kept for callers.
  const { data, error } = await supabase.rpc('get_or_create_conversation', {
    p_other_id: otherUserId,
    p_group_context_id: groupContextId ?? null,
  });
  if (error || !data) {
    console.error('Error opening conversation:', error);
    throw new Error(error?.message || 'This conversation could not be opened.');
  }
  return data as string;
}

export interface ConversationWithStatus extends Conversation {
  status: ConversationStatus;
  initiated_by_id: string | null;
  participant_1_role?: string | null;
  participant_2_role?: string | null;
}

/**
 * Get a single conversation with status and participant roles (for request UI)
 */
export async function getConversationWithStatus(
  conversationId: string
): Promise<ConversationWithStatus | null> {
  const { data, error } = await supabase
    .from('conversations')
    .select(`
      *,
      participant_1:profiles!conversations_participant_1_id_fkey(id, role),
      participant_2:profiles!conversations_participant_2_id_fkey(id, role)
    `)
    .eq('id', conversationId)
    .single();

  if (error || !data) return null;
  const c = data as any;
  return {
    ...c,
    participant_1_role: c.participant_1?.role ?? null,
    participant_2_role: c.participant_2?.role ?? null,
  } as ConversationWithStatus;
}

/**
 * Answer a student-to-student message request (recipient only), through
 * respond_to_message_request (migration 293). `userId` is kept for callers.
 */
async function respondToRequest(conversationId: string, accept: boolean): Promise<void> {
  const { error } = await supabase.rpc('respond_to_message_request', {
    p_conversation_id: conversationId,
    p_accept: accept,
  });
  if (error) throw new Error(error.message || 'That did not work. Try again.');
}

export async function acceptConversationRequest(conversationId: string, _userId: string): Promise<void> {
  await respondToRequest(conversationId, true);
}

export async function declineConversationRequest(conversationId: string, _userId: string): Promise<void> {
  await respondToRequest(conversationId, false);
}

/**
 * Check if the current user can send a message in this conversation (student-student request flow).
 */
export async function canSendMessageInConversation(
  conversationId: string,
  senderId: string
): Promise<{ allowed: boolean; reason?: string }> {
  const conv = await getConversationWithStatus(conversationId);
  if (!conv) return { allowed: false, reason: 'Conversation not found' };
  const status = conv.status ?? null;
  if (status === 'DECLINED') return { allowed: false, reason: 'This request was declined.' };
  if (status === 'ACCEPTED' || status === null) return { allowed: true };
  if (status !== 'PENDING') return { allowed: true };
  const isStudentStudent =
    (conv.participant_1_role ?? '').toLowerCase() === 'student' &&
    (conv.participant_2_role ?? '').toLowerCase() === 'student';
  if (!isStudentStudent) return { allowed: true };
  // PENDING is only ever set by the first message (send_message), so no count
  // is needed. This is a UI hint; send_message enforces the same rule.
  const initiatedBy = conv.initiated_by_id;
  if (initiatedBy === senderId) {
    return { allowed: false, reason: 'Waiting for them to accept your message request.' };
  }
  return { allowed: false, reason: 'Accept the message request to continue chatting.' };
}

type InboxRow = {
  id: string;
  participant_1_id: string;
  participant_2_id: string;
  created_at: string;
  last_message_at: string | null;
  last_message_preview: string | null;
  status: ConversationStatus;
  initiated_by_id: string | null;
  group_context_id: string | null;
  other_id: string;
  other_username: string | null;
  other_display_name: string | null;
  other_full_name: string | null;
  other_avatar_url: string | null;
  other_role: string | null;
  unread_count: number;
};

/**
 * The inbox in one request (get_inbox, migration 293): every conversation of
 * the signed-in user, newest first, with the other person, the preview and an
 * unread count from that person's read time. `userId` is kept for callers.
 */
export async function getConversations(
  _userId: string
): Promise<ConversationWithParticipant[]> {
  const { data, error } = await supabase.rpc('get_inbox', { p_limit: 200 });
  if (error) {
    console.error('Error fetching conversations:', error);
    throw error;
  }
  return ((data ?? []) as InboxRow[]).map((r) => ({
    id: r.id,
    participant_1_id: r.participant_1_id,
    participant_2_id: r.participant_2_id,
    created_at: r.created_at,
    last_message_at: r.last_message_at ?? undefined,
    last_message_preview: r.last_message_preview ?? undefined,
    status: r.status ?? null,
    initiated_by_id: r.initiated_by_id,
    group_context_id: r.group_context_id,
    other_participant: {
      id: r.other_id,
      username: r.other_username ?? undefined,
      display_name: r.other_display_name ?? undefined,
      full_name: r.other_full_name ?? undefined,
      avatar_url: r.other_avatar_url ?? undefined,
      role: (r.other_role ?? undefined) as ConversationWithParticipant['other_participant']['role'],
    },
    unread_count: r.unread_count ?? 0,
  }));
}

/** Total unread messages for the badge (get_unread_count, migration 293). */
export async function getUnreadMessageCount(): Promise<number> {
  const { data, error } = await supabase.rpc('get_unread_count');
  if (error) {
    console.error('Error loading unread count:', error);
    return 0;
  }
  return typeof data === 'number' ? data : Number(data) || 0;
}

// ==================== MESSAGES ====================

export const MESSAGE_PAGE_SIZE = 50;

type MessagePageRow = Message & {
  has_attachment: boolean;
  sender_username: string | null;
  sender_display_name: string | null;
  sender_full_name: string | null;
  sender_avatar_url: string | null;
};

export type MessagePage = { messages: MessageWithSender[]; hasMore: boolean };

/**
 * One page of a conversation (get_messages, migration 294), returned OLDEST
 * FIRST for display. Without `before` it is the latest page; with it, the page
 * just older than that message. Works for participants and for a parent
 * reading a child's tutor thread (from the link date on).
 */
export async function getMessagePage(
  conversationId: string,
  currentUserId: string,
  before?: Pick<Message, 'id' | 'created_at'> | null,
  limit: number = MESSAGE_PAGE_SIZE
): Promise<MessagePage> {
  const { data, error } = await supabase.rpc('get_messages', {
    p_conversation_id: conversationId,
    p_before_created_at: before?.created_at ?? null,
    p_before_id: before?.id ?? null,
    p_limit: limit,
  });
  if (error) {
    console.error('Error fetching messages:', error);
    throw error;
  }
  const rows = (data ?? []) as MessagePageRow[];
  const messages = rows
    .slice()
    .reverse()
    .map((r) => ({
      ...r,
      sender: {
        id: r.sender_id,
        username: r.sender_username ?? undefined,
        display_name: r.sender_display_name ?? undefined,
        full_name: r.sender_full_name ?? undefined,
        avatar_url: r.sender_avatar_url ?? undefined,
      },
      is_own_message: r.sender_id === currentUserId,
    })) as MessageWithSender[];
  return { messages, hasMore: rows.length >= limit };
}

/** The latest page of a conversation, oldest first (kept for existing callers). */
export async function getMessages(
  conversationId: string,
  currentUserId: string
): Promise<MessageWithSender[]> {
  return (await getMessagePage(conversationId, currentUserId)).messages;
}

export type SendMessageOptions = {
  /** Path returned by uploadMessageAttachment (private bucket, migration 290). */
  attachmentPath?: string | null;
  attachmentType?: 'image' | 'file' | 'voice' | null;
  attachmentName?: string | null;
  attachmentMime?: string | null;
  attachmentSize?: number | null;
};

/**
 * Send a message through send_message (migration 292): one database call that
 * checks the sender may post here (participant, request rules, not a parent
 * reading a child's thread), validates the attachment, applies the rate limit,
 * saves the row, updates the preview and delivers it live — or does nothing.
 * `senderId` is kept for callers; the database uses the signed-in user.
 */
export async function sendMessage(
  conversationId: string,
  _senderId: string,
  content: string,
  options?: SendMessageOptions
): Promise<Message> {
  const text = content.trim();
  const path = options?.attachmentPath?.trim() || null;
  if (!text && !path) {
    throw new Error('Message must have text or an attachment.');
  }

  const { data, error } = await supabase.rpc('send_message', {
    p_conversation_id: conversationId,
    p_content: text || null,
    p_attachment_path: path,
    p_attachment_type: path ? options?.attachmentType ?? null : null,
    p_attachment_name: path ? options?.attachmentName ?? null : null,
  });

  if (error || !data) {
    console.error('Error sending message:', error);
    throw new Error(error?.message || 'That did not send. Try again.');
  }

  const row = (Array.isArray(data) ? data[0] : data) as Message;
  emitLocalSent(row);
  return row;
}

/**
 * Record that the signed-in user has read this conversation up to now
 * (mark_conversation_read, migration 293). `currentUserId` is kept for callers.
 */
export async function markMessagesAsRead(
  conversationId: string,
  _currentUserId: string
): Promise<void> {
  const { error } = await supabase.rpc('mark_conversation_read', { p_conversation_id: conversationId });
  if (error) {
    console.error('Error marking messages as read:', error);
    // Not critical.
  }
  notifyConversationRead(conversationId);
}

/**
 * Subscribe to new messages in a conversation
 */
export function subscribeToMessages(
  conversationId: string,
  callback: (message: Message) => void
): { unsubscribe: () => void } {
  // Messages from the other side arrive on the viewer's own private channel
  // (lib/messaging/live, migration 291), filtered to this conversation. The
  // viewer's own sends in this tab are echoed locally by sendMessage, so a
  // screen that relies on this subscription still shows what it just sent.
  let stopLive: (() => void) | null = null;
  let cancelled = false;
  const stopLocal = onLocalSent(conversationId, callback);
  void supabase.auth.getSession().then(({ data }) => {
    const uid = data.session?.user?.id;
    if (cancelled || !uid) return;
    stopLive = onLiveMessage(uid, (e) => {
      if (e.message.conversation_id === conversationId) callback(e.message);
    });
  });
  return {
    unsubscribe: () => {
      cancelled = true;
      stopLocal();
      stopLive?.();
    },
  };
}

type SentListener = { conversationId: string; cb: (message: Message) => void };
const sentListeners = new Set<SentListener>();

function onLocalSent(conversationId: string, cb: (message: Message) => void): () => void {
  const entry = { conversationId, cb };
  sentListeners.add(entry);
  return () => {
    sentListeners.delete(entry);
  };
}

function emitLocalSent(message: Message) {
  sentListeners.forEach((l) => {
    if (l.conversationId === message.conversation_id) l.cb(message);
  });
}

// ==================== UTILITIES ====================

/**
 * Request browser notification permission
 */
export async function requestNotificationPermission(): Promise<boolean> {
  if (!('Notification' in window)) {
    console.warn('Browser does not support notifications');
    return false;
  }

  if (Notification.permission === 'granted') {
    return true;
  }

  if (Notification.permission !== 'denied') {
    const permission = await Notification.requestPermission();
    return permission === 'granted';
  }

  return false;
}
