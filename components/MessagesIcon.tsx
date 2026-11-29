'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';
import { onConversationRead, onLiveMessage } from '@/lib/messaging/live';

interface MessagesIconProps {
  userId: string;
  role: 'student' | 'tutor' | 'parent' | 'reviewer' | 'admin';
  variant?: 'dark' | 'light';
}

export default function MessagesIcon({ userId, role, variant = 'dark' }: MessagesIconProps) {
  const router = useRouter();
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    loadUnreadCount();

    // Live: this user's own private channel only (lib/messaging/live,
    // migration 291). A message from someone else bumps the badge straight
    // from the payload; reading a conversation in this tab re-counts.
    const stopLive = onLiveMessage(userId, (e) => {
      if (e.audience !== 'participant' || e.message.sender_id === userId) return;
      setUnreadCount((n) => n + 1);
    });
    const stopRead = onConversationRead(() => {
      void loadUnreadCount();
    });

    return () => {
      stopLive();
      stopRead();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  async function loadUnreadCount() {
    try {
      // Get all conversations for this user
      const { data: conversations } = await supabase
        .from('conversations')
        .select('id')
        .or(`participant_1_id.eq.${userId},participant_2_id.eq.${userId}`);

      if (!conversations || conversations.length === 0) {
        setUnreadCount(0);
        return;
      }

      const conversationIds = conversations.map(c => c.id);

      // Count unread messages in these conversations
      const { count } = await supabase
        .from('messages')
        .select('*', { count: 'exact', head: true })
        .in('conversation_id', conversationIds)
        .eq('is_read', false)
        .neq('sender_id', userId);

      setUnreadCount(count || 0);
    } catch (error) {
      console.error('Error loading unread count:', error);
    }
  }

  function handleClick() {
    const path = role === 'student' ? '/student/messages' : 
                 role === 'tutor' ? '/tutor/messages' : 
                 '/parent/messages';
    router.push(path);
  }

  const btnCls = variant === 'light'
    ? 'relative w-9 h-9 flex items-center justify-center text-gray-500 hover:text-itutor-green hover:bg-gray-50 hover:border-itutor-green border border-gray-200 rounded-xl bg-gray-50 transition-colors'
    : 'relative p-1.5 sm:p-2 text-gray-400 hover:text-itutor-white transition-colors rounded-lg hover:bg-gray-800';

  return (
    <button
      onClick={handleClick}
      className={btnCls}
    >
      <svg className="w-5 h-5 sm:w-6 sm:h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
      </svg>
      
      {/* Unread Badge */}
      {unreadCount > 0 && (
        <span className="absolute top-0 right-0 inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] sm:text-xs font-bold leading-none text-white transform translate-x-1/2 -translate-y-1/2 bg-blue-500 rounded-full">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </button>
  );
}

