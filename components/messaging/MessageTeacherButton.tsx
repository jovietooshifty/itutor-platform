'use client';

/**
 * "Message teacher" on a class page, before joining.
 *
 * Opens (or reuses) the ordinary 1:1 conversation with the class's tutor
 * through get_or_create_conversation — the database decides whether this pair
 * may talk (students: always; parents: the tutor has a published class or
 * already teaches their child, migrations 292/295) — then goes to that
 * conversation in the viewer's own Messages screen.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChatCircleText } from '@phosphor-icons/react';
import { Button } from '@/components/ui';
import { getOrCreateConversation } from '@/lib/services/notificationService';

export default function MessageTeacherButton({
  tutorId,
  tutorName,
  audience,
  className,
}: {
  tutorId: string;
  tutorName: string;
  audience: 'student' | 'parent';
  className?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = tutorName.split(' ')[0] || tutorName;

  const open = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const conversationId = await getOrCreateConversation('', tutorId);
      router.push(
        audience === 'student'
          ? `/student/messages/${conversationId}`
          : `/parent/messages?tutor=${encodeURIComponent(tutorId)}`
      );
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'That did not work. Try again.');
      setBusy(false);
    }
  };

  return (
    <div className={className}>
      <Button size="md" variant="outline" block="always" disabled={busy} onClick={() => void open()}>
        <ChatCircleText size={18} weight="bold" aria-hidden />
        {busy ? 'Opening…' : `Message ${first}`}
      </Button>
      {error ? (
        <p role="alert" className="mt-ds-1 font-body text-[13px] font-extrabold text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
