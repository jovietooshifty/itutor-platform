'use client';

/**
 * Live message delivery (migration 291).
 *
 * ONE private Realtime Broadcast channel per signed-in user, topic
 * "user:<id>". The database pushes each new message only to its recipient and
 * to any parent allowed to read it; Realtime Authorization lets a user join
 * only their own topic. Every screen in the tab shares this single channel —
 * the badge, the inbox and an open thread all register a listener here rather
 * than opening channels of their own.
 *
 * The payload carries everything a screen needs to update itself (message +
 * new preview), so nothing refetches on a new message.
 *
 * Local events: when a screen marks a conversation read, it calls
 * notifyConversationRead() so the badge in the same tab can update without
 * waiting for anything from the server.
 */

import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase/client';
import type { ConversationStatus, Message } from '@/lib/types/notifications';

export type LiveMessageEvent = {
  message: Message & { has_attachment?: boolean };
  conversation: {
    id: string;
    status: ConversationStatus;
    initiated_by_id: string | null;
    last_message_preview: string | null;
    last_message_at: string;
  };
  /** 'parent' when delivered because the viewer is a parent reading a child's tutor thread. */
  audience: 'participant' | 'parent';
};

type Listener = (e: LiveMessageEvent) => void;
type ReadListener = (conversationId: string) => void;

const listeners = new Set<Listener>();
const readListeners = new Set<ReadListener>();
let channel: RealtimeChannel | null = null;
let channelUser: string | null = null;
let generation = 0;

function teardown() {
  generation++;
  if (channel) void supabase.removeChannel(channel);
  channel = null;
  channelUser = null;
}

async function ensure(userId: string) {
  if (channelUser === userId) return;
  teardown();
  channelUser = userId;
  const mine = generation;
  try {
    // Private channels are authorised with the user's JWT.
    await supabase.realtime.setAuth();
  } catch {
    // supabase-js also sets it from the session; carry on.
  }
  if (mine !== generation) return; // torn down / switched user meanwhile
  channel = supabase
    .channel(`user:${userId}`, { config: { private: true } })
    .on('broadcast', { event: 'message' }, ({ payload }) => {
      const e = payload as LiveMessageEvent;
      if (!e?.message?.id) return;
      listeners.forEach((l) => {
        try {
          l(e);
        } catch (err) {
          console.error('[messaging/live] listener failed', err);
        }
      });
    })
    .subscribe();
}

/** Listen for messages delivered to this user. Returns an unsubscribe function. */
export function onLiveMessage(userId: string, cb: Listener): () => void {
  listeners.add(cb);
  void ensure(userId);
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0) teardown();
  };
}

/** Tell other screens in this tab that a conversation was just read. */
export function notifyConversationRead(conversationId: string) {
  readListeners.forEach((l) => l(conversationId));
}

export function onConversationRead(cb: ReadListener): () => void {
  readListeners.add(cb);
  return () => {
    readListeners.delete(cb);
  };
}
