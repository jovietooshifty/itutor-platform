'use client';

/**
 * Unread message count for the signed-in user, kept live.
 *
 * Counts with get_unread_count (migration 293, from per-user read times), then
 * listens on the user's own channel: a message from someone else bumps the
 * count straight from the payload, and reading a conversation re-counts.
 * Re-counts on `refreshKey` change too (the shells pass the pathname).
 *
 * Chrome, not content: any failure leaves the count at 0 rather than showing
 * an error or inventing a dot.
 */

import { useEffect, useState } from 'react';
import { getUnreadMessageCount } from '@/lib/services/notificationService';
import { onConversationRead, onLiveMessage } from '@/lib/messaging/live';

export function useUnreadMessages(userId: string | null | undefined, refreshKey?: unknown): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    getUnreadMessageCount()
      .then((n) => {
        if (!cancelled) setCount(n);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId, refreshKey]);

  useEffect(() => {
    if (!userId) return;
    const stopLive = onLiveMessage(userId, (e) => {
      if (e.audience === 'participant' && e.message.sender_id !== userId) setCount((n) => n + 1);
    });
    const stopRead = onConversationRead(() => {
      void getUnreadMessageCount().then(setCount).catch(() => {});
    });
    return () => {
      stopLive();
      stopRead();
    };
  }, [userId]);

  return count;
}
