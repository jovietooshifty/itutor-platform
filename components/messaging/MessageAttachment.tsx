'use client';

/**
 * A chat attachment (image, voice note or PDF), opened through
 * /api/messages/attachment/<id> — never a stored public link. The route checks
 * the viewer may see the message and redirects to a short-lived signed URL, so
 * <img>/<audio> just point at it. Shared by every new-UI thread (student,
 * tutor, parent) so the rule cannot drift between them.
 *
 * Retention (prepared, not switched on): when a future job removes an old file
 * it sets attachment_expired_at, and this shows "Attachment expired".
 */

import { useState } from 'react';
import { Paperclip } from '@phosphor-icons/react';
import { messageAttachmentHref } from '@/lib/utils/messageAttachments';

export type AttachmentMessage = {
  id: string;
  attachment_type?: string | null;
  attachment_name?: string | null;
  attachment_path?: string | null;
  attachment_url?: string | null;
  attachment_expired_at?: string | null;
  has_attachment?: boolean;
};

export function hasAttachment(m: AttachmentMessage): boolean {
  return Boolean(m.has_attachment || m.attachment_path || m.attachment_url) && Boolean(m.attachment_type);
}

export default function MessageAttachment({ m }: { m: AttachmentMessage }) {
  const [broken, setBroken] = useState(false);
  if (!hasAttachment(m) || m.id.startsWith('local-')) return null;

  if (m.attachment_expired_at || broken) {
    return (
      <p className="flex items-center gap-ds-2 font-body text-[13px] italic opacity-75">
        <Paperclip size={16} weight="bold" aria-hidden className="shrink-0" />
        {m.attachment_expired_at ? 'Attachment expired' : 'Attachment unavailable'}
      </p>
    );
  }

  const href = messageAttachmentHref(m.id);
  if (m.attachment_type === 'image') {
    return (
      <a href={href} target="_blank" rel="noreferrer" className="block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={href}
          alt={m.attachment_name ?? 'Image'}
          loading="lazy"
          onError={() => setBroken(true)}
          className="max-h-60 max-w-full rounded-ds-sm object-cover"
        />
      </a>
    );
  }
  if (m.attachment_type === 'voice') {
    return <audio controls preload="none" src={href} className="h-10 w-[240px] max-w-full" />;
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="flex min-w-0 items-center gap-ds-2 font-extrabold text-current underline underline-offset-2"
    >
      <Paperclip size={16} weight="bold" aria-hidden className="shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{m.attachment_name || 'Attachment'}</span>
    </a>
  );
}
