'use client';

/**
 * A parent's VIEW-ONLY window onto their child's thread with a tutor (§9.4,
 * migrations 225 / 294 / 296).
 *
 * Reads through the same function as every other thread (get_messages), so
 * the database applies the rules: tutor threads only, messages from the link
 * date on. Paged: the latest 50, then 50 older on request. Live: new messages
 * arrive on the parent's own channel (lib/messaging/live), delivered there by
 * the database only when the parent may read them.
 *
 * Deliberately has no send function. send_message refuses a parent in a
 * child's thread anyway; the UI has no composer.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { getMessagePage } from '@/lib/services/notificationService';
import { onLiveMessage } from '@/lib/messaging/live';
import type { Message } from '@/lib/types/notifications';

export function useReadOnlyThread(conversationId: string | null) {
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<string | null>(null);

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setViewerId(data.session?.user?.id ?? null));
  }, []);

  useEffect(() => {
    current.current = conversationId;
    setMessages([]);
    setHasMore(false);
    setError(null);
    if (!conversationId || !viewerId) return;
    setLoading(true);
    getMessagePage(conversationId, viewerId)
      .then((page) => {
        if (current.current !== conversationId) return;
        setMessages(page.messages);
        setHasMore(page.hasMore);
      })
      .catch(() => {
        if (current.current === conversationId) setError('This conversation could not be loaded.');
      })
      .finally(() => {
        if (current.current === conversationId) setLoading(false);
      });
  }, [conversationId, viewerId]);

  useEffect(() => {
    if (!conversationId || !viewerId) return;
    return onLiveMessage(viewerId, (e) => {
      if (e.message.conversation_id !== conversationId) return;
      setMessages((prev) => (prev.some((m) => m.id === e.message.id) ? prev : [...prev, e.message]));
    });
  }, [conversationId, viewerId]);

  const loadOlder = useCallback(async () => {
    const oldest = messages[0];
    if (!conversationId || !viewerId || !oldest || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await getMessagePage(conversationId, viewerId, oldest);
      if (current.current !== conversationId) return;
      setMessages((prev) => [...page.messages.filter((m) => !prev.some((x) => x.id === m.id)), ...prev]);
      setHasMore(page.hasMore);
    } catch {
      setError('Older messages did not load. Try again.');
    } finally {
      setLoadingOlder(false);
    }
  }, [conversationId, viewerId, messages, loadingOlder]);

  return { messages, hasMore, loading, loadingOlder, error, loadOlder };
}

export function threadStamp(iso: string): string {
  return new Date(iso).toLocaleString('en-TT', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/Port_of_Spain',
  });
}
