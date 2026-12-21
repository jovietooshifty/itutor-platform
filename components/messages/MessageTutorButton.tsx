'use client';

/**
 * "Message <tutor>" for students and parents, on tutor profiles and class
 * pages (owner, 30 Nov 2026: anyone browsing can ask a tutor a question,
 * not only people the tutor already teaches).
 *
 * - Parent: opens /parent/messages?tutor=<id>. That screen creates the
 *   conversation on open and lists the tutor even with no child taught.
 * - Student: finds or creates the conversation, then opens
 *   /student/messages/<conversationId>. A linked parent still sees the
 *   student's threads (mig 225), so this adds no unseen channel.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, type ButtonProps } from '@/components/ui';
import { useProfile } from '@/lib/hooks/useProfile';
import { getOrCreateConversation } from '@/lib/services/notificationService';

export default function MessageTutorButton({
  tutorId,
  tutorName,
  audience,
  variant = 'outline',
  size = 'lg',
  block = true,
  className,
}: {
  tutorId: string;
  tutorName: string;
  audience: 'student' | 'parent';
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  block?: ButtonProps['block'];
  className?: string;
}) {
  const router = useRouter();
  const { profile } = useProfile();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const first = tutorName.trim().split(/\s+/)[0] || 'tutor';

  // Not on your own class or profile.
  if (profile?.id && profile.id === tutorId) return null;

  const open = async () => {
    setErr(null);
    if (audience === 'parent') {
      router.push(`/parent/messages?tutor=${encodeURIComponent(tutorId)}`);
      return;
    }
    if (!profile?.id) {
      setErr('Still loading your account. Try again in a moment.');
      return;
    }
    setBusy(true);
    try {
      const convId = await getOrCreateConversation(profile.id, tutorId);
      router.push(`/student/messages/${convId}`);
    } catch {
      setErr('That conversation could not be opened. Try again.');
      setBusy(false);
    }
  };

  return (
    <div className={className}>
      <Button block={block} size={size} variant={variant} icon="chat" disabled={busy} onClick={() => void open()}>
        {busy ? 'Opening…' : `Message ${first}`}
      </Button>
      {err ? (
        <p role="alert" className="pt-ds-2 font-body text-[13px] font-extrabold text-danger">
          {err}
        </p>
      ) : null}
    </div>
  );
}
