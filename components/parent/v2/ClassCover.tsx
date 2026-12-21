'use client';

/**
 * ClassCover — a class's picture, the same on its Explore card and its page,
 * so opening a card reads as that card growing rather than a new screen.
 *
 * BANNERS ARE SHOWN (14 Nov). Tutors make class banners in the Banner
 * Builder, and every one on production is 4:1 (1600x400 / 1280x320), so the
 * cover is drawn at aspect 4:1 by its callers and the banner is never cropped.
 * The colour block uses the same 4:1 box, so a grid mixing both keeps one
 * rhythm (the 10 Nov QA problem was a non-banner photo at a fixed height).
 * Built-in default thumbnails stored in cover_image are not banners and fall
 * back to the colour block, as does an image that fails to load.
 *
 * The tutor's uploaded cover when there is one. Otherwise a panel in the
 * class's subject colour (the same colour as its SubjectTile everywhere else
 * in the app) with a faint dot pattern.
 *
 * NO LETTERS (owner, 13 Dec 2026). The placeholder used to print the subject's
 * two-letter code twice, once as a huge watermark hanging off the right edge
 * (the clipped "CC") and once as a chip. Both are gone; nothing is positioned
 * past the box any more, so nothing can be clipped.
 *
 * ON A CLASS'S OWN PAGE (16 Dec 2026, owner) a class with no banner shows NO
 * cover at all: a solid colour block above the title says nothing. Callers pass
 * `hideWhenEmpty` there. Cards in a grid keep the block, for the shared rhythm.
 *
 * PROVISIONAL VISUALS: no frame draws a cover-less class.
 */

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { isDefaultThumbnail } from '@/lib/defaultThumbnails';
import type { SubjectColor } from '@/components/ui';
import { subjectColor } from './subjectTile';

const FILL: Record<SubjectColor, string> = {
  green: 'bg-brand',
  yellow: 'bg-accent-yellow',
  orange: 'bg-accent-orange',
  sage: 'bg-on-ink-muted',
};

// Ink (#0d2318) dots at 9% on a 14px grid: texture without competing with the
// card text. A literal rgba because the pattern is a background-image, where
// the theme's alpha utilities do not reach.
const DOTS = {
  backgroundImage: 'radial-gradient(rgba(13, 35, 24, 0.09) 1.5px, transparent 1.6px)',
  backgroundSize: '14px 14px',
} as const;

export interface ClassCoverProps {
  image?: string | null;
  /** Subject, or the class name when there is no subject. */
  subject: string | null | undefined;
  className?: string;
  /** Render nothing, instead of the colour block, when there is no real banner. */
  hideWhenEmpty?: boolean;
}

export function ClassCover({ image, subject, className, hideWhenEmpty }: ClassCoverProps) {
  const [failed, setFailed] = useState(false);
  if (image && !failed && !isDefaultThumbnail(image)) {
    // eslint-disable-next-line @next/next/no-img-element -- class covers are user
    // uploads on the allow-listed Supabase domain; next/image buys nothing here.
    return (
      <img
        src={image}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
        className={cn('block w-full bg-surface-sunken object-cover', className)}
      />
    );
  }
  if (hideWhenEmpty) return null;
  const color = subjectColor(subject);
  return (
    <div
      aria-hidden
      className={cn('relative flex w-full items-center justify-center overflow-hidden text-ink', FILL[color], className)}
    >
      <span className="pointer-events-none absolute inset-0" style={DOTS} />
    </div>
  );
}

export default ClassCover;
