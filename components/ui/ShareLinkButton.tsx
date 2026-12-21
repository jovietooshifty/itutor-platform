'use client';

/**
 * ShareLinkButton — the one Share button every share surface in the new UI
 * uses (owner, 13 Dec 2026).
 *
 * It opens the phone's own share sheet (lib/ui/nativeShare), which already
 * lists WhatsApp, Instagram, Messages and the rest, so there are no rows of
 * app buttons and no pre-written message for the person to edit. Where the
 * browser has no share sheet (most desktops) the same button reads "Copy
 * link" and copies instead.
 *
 * `showLink` adds the link itself under the button with its own Copy button,
 * for people who would rather paste it somewhere by hand.
 *
 * The preview the recipient sees (class name, banner image) comes from the
 * shared page's metadata, not from anything sent here: pass `text` only when
 * the link alone would make no sense.
 */

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { canNativeShare, shareLink, type ShareOutcome } from '@/lib/ui/nativeShare';
import { Button, type ButtonProps } from './Button';
import { DsIcon } from './icons';

export interface ShareLinkButtonProps {
  url: string;
  /** Title handed to the share sheet. Default "iTutor". */
  title?: string;
  /** Optional line of text with the link. Leave out where the link speaks for itself. */
  text?: string;
  /** Button label where a share sheet exists. Default "Share". */
  label?: string;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  /** Default 'always': full width in a sheet or card. */
  block?: ButtonProps['block'];
  /** Show the link under the button with a Copy button. */
  showLink?: boolean;
  /** Told what happened (shared / copied / dismissed / failed). */
  onOutcome?: (outcome: ShareOutcome) => void;
  className?: string;
}

type Flash = 'copied' | 'failed' | null;

export function ShareLinkButton({
  url,
  title,
  text,
  label = 'Share',
  variant = 'primary',
  size = 'lg',
  block = 'always',
  showLink,
  onOutcome,
  className,
}: ShareLinkButtonProps) {
  // Unknown until mounted: the server cannot know whether the browser has a
  // share sheet, so the first render says "Share" and corrects itself.
  const [native, setNative] = useState(true);
  useEffect(() => setNative(canNativeShare()), []);

  const [flash, setFlash] = useState<Flash>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const later = (fn: () => void) => {
    timers.current.push(window.setTimeout(fn, 2500));
  };

  const share = async () => {
    const outcome = await shareLink({ url, title, text });
    onOutcome?.(outcome);
    if (outcome === 'copied' || outcome === 'failed') {
      setFlash(outcome);
      later(() => setFlash(null));
    }
  };

  const copyOnly = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
      later(() => setLinkCopied(false));
      onOutcome?.('copied');
    } catch {
      // The link is on screen and selectable; nothing more to do.
      onOutcome?.('failed');
    }
  };

  const buttonLabel =
    flash === 'copied' ? 'Link copied' : flash === 'failed' ? "Couldn't share" : native ? label : 'Copy link';

  return (
    <div className={cn('flex flex-col gap-ds-2', className)}>
      <Button variant={variant} size={size} block={block} icon={native ? 'share' : 'link'} onClick={share}>
        {buttonLabel}
      </Button>
      {showLink ? (
        <div className="flex min-h-11 items-center gap-ds-2 rounded-ds-sm bg-surface-sunken pl-ds-3">
          <span className="min-w-0 flex-1 select-all truncate font-body text-[13px] text-ink-muted" title={url}>
            {url}
          </span>
          <button
            type="button"
            onClick={copyOnly}
            className="ds-press inline-flex h-11 shrink-0 items-center gap-ds-1h rounded-ds-sm border-0 bg-transparent px-ds-3 font-body text-[13px] font-extrabold text-ink cursor-pointer"
          >
            <DsIcon name="link" size={16} />
            {linkCopied ? 'Copied' : 'Copy'}
          </button>
        </div>
      ) : null}
      <span className="sr-only" role="status" aria-live="polite">
        {flash === 'copied' || linkCopied ? 'Link copied' : flash === 'failed' ? 'Could not share the link' : ''}
      </span>
    </div>
  );
}

export default ShareLinkButton;
