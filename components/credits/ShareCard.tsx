'use client';

// The referral share card: the personal link, Copy, and ONE Share button that
// opens the phone's share sheet (lib/ui/nativeShare), which already lists
// WhatsApp, Instagram and the rest. Owners asked (13 Dec) for that in place of
// a row of app buttons and a QR, and for no pre-written message: the link goes
// out on its own. Where there is no share sheet the link is copied and the
// card says "Link copied".
//
// Copy → Copied is a morph, not a swap: both labels sit in the same grid
// cell (so the button never changes width) and cross-fade with a 2px blur,
// which reads as one label turning into the other. A live region says it
// out loud for screen readers.

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Share2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { pressable } from '@/components/credits/press';
import { canNativeShare, shareLink } from '@/lib/ui/nativeShare';

const morph =
  'col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 transition-[opacity,filter,transform] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-opacity';
const shown = 'opacity-100 blur-0 scale-100';
const hidden = 'opacity-0 blur-[2px] scale-90 motion-reduce:blur-0 motion-reduce:scale-100';

export default function ShareCard({ link, compact = false }: { link: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  // Read after mount: the server render has no navigator.
  const [canShare, setCanShare] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setCanShare(canNativeShare());
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const copy = async (then?: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setHint(then ?? null);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      setHint('Copy the link above by hand.');
    }
  };

  /** The phone's share sheet, or a copy with "Link copied" where there is none. */
  const share = async () => {
    const outcome = await shareLink({ url: link, title: 'iTutor' });
    if (outcome === 'copied') {
      setCopied(true);
      setHint('Link copied. Send it to a friend.');
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1800);
    } else if (outcome === 'failed') {
      setHint('Copy the link above by hand.');
    } else {
      setHint(null);
    }
  };

  const button = cn(
    'inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-background px-3 text-sm font-semibold text-ink hover:bg-zinc-50',
    pressable
  );

  // Compact (the dashboard strip) is ONE row: link, Copy and a share icon.
  // Where there is no share sheet (desktop Firefox) the icon would only copy
  // again, so Copy is the whole job there.
  const linkRow = (
    <div
      className={cn(
        'flex min-w-0 items-center gap-1.5 rounded-xl border border-border pl-3.5',
        compact ? 'bg-white py-1 pr-1' : 'bg-zinc-50 py-1.5 pr-1.5'
      )}
    >
      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink" title={link}>
        {link.replace(/^https?:\/\//, '')}
      </span>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={copied ? 'Link copied' : 'Copy link'}
        className={cn(
          'grid shrink-0 rounded-lg bg-brand-deep px-3.5 text-xs font-semibold text-white hover:bg-brand-dark',
          compact ? 'h-8' : 'h-9',
          pressable
        )}
      >
        <span aria-hidden className={cn(morph, copied ? hidden : shown)}>
          <Copy className="size-3.5" /> Copy
        </span>
        <span aria-hidden className={cn(morph, copied ? shown : hidden)}>
          <Check className="size-3.5" /> Copied
        </span>
      </button>
      {compact && canShare ? (
        <button
          type="button"
          onClick={() => void share()}
          aria-label="Share your link"
          title="Share your link"
          className={cn(
            'grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-background text-ink hover:bg-zinc-100',
            pressable
          )}
        >
          <Share2 className="size-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
  const live = <span className="sr-only" aria-live="polite">{copied ? 'Link copied' : ''}</span>;

  if (compact) {
    return (
      <div className="min-w-0">
        {linkRow}
        {live}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {linkRow}
      {live}

      <button type="button" onClick={() => void share()} className={cn(button, 'w-full')}>
        <Share2 className="size-4 shrink-0" aria-hidden /> Share
      </button>

      {hint ? (
        <p className="text-xs text-muted-foreground" role="status">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
