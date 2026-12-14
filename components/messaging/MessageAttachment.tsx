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
import { cn } from '@/lib/utils';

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
  const [loaded, setLoaded] = useState(false);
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
    // T21 (13 Dec 2026, a photo showed as a solid black bar). Three causes,
    // three guards:
    // - the photo sat straight on my bubble's ink background, so anything
    //   transparent in it rendered as near-black: it now has its own white
    //   tile;
    // - it had no size until loaded (and was lazy), so the bubble was an empty
    //   dark strip until then and the thread jumped as it grew: the tile holds
    //   a fixed width and a minimum height while it loads;
    // - a photo that is black in storage (blank canvas on iOS, see
    //   safePhoto.ts) cannot be repaired here; new uploads are checked.
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        aria-label={`Open image${m.attachment_name ? `: ${m.attachment_name}` : ''}`}
        className="block overflow-hidden rounded-ds-sm bg-white"
        style={{ width: 'min(240px, 100%)' }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={href}
          alt={m.attachment_name ?? 'Image'}
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => setBroken(true)}
          className={cn(
            'block h-auto max-h-[320px] w-full object-contain',
            loaded ? '' : 'min-h-[160px] animate-pulse bg-surface-sunken'
          )}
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
