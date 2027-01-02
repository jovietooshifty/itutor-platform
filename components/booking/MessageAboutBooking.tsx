'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { getOrCreateConversation } from '@/lib/services/notificationService';

/**
 * Opens the private chat with the other person on a booking.
 *
 * A booking page lists what happened to the booking. Talking happens in Messages,
 * where a message can be reported and its sender blocked.
 */
export default function MessageAboutBooking({
  meId,
  otherId,
  otherName,
  basePath,
}: {
  meId: string;
  otherId: string;
  otherName: string;
  basePath: '/student/messages' | '/tutor/messages';
}) {
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = async () => {
    setOpening(true);
    setError(null);
    try {
      // The thread address, not the inbox: a chat with no messages is not listed there yet.
      const id = await getOrCreateConversation(meId, otherId);
      router.push(`${basePath}/${id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This conversation could not be opened.');
      setOpening(false);
    }
  };

  return (
    <div className="p-4 border-t border-gray-200 bg-white">
      <button
        type="button"
        onClick={() => void open()}
        disabled={opening}
        className="w-full bg-gradient-to-r from-itutor-green to-emerald-600 hover:from-emerald-600 hover:to-itutor-green text-white px-6 py-2 rounded-lg font-semibold transition disabled:opacity-50"
      >
        Message {otherName}
      </button>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
