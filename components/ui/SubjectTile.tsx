'use client';

/**
 * SubjectTile — a square tile in the subject's colour, giving every class a
 * recognisable colour without photos.
 *
 * NO LETTERS (owner, 13 Dec 2026: "remove the two letter icons"). The tile
 * used to print a two-letter subject code ("MA", "HI", "CH"); it now carries a
 * neutral class glyph instead. `code` is still accepted so existing callers
 * keep compiling, but it is never shown.
 *
 * Assign a colour per subject once and keep it everywhere the subject appears,
 * in the parent and student apps alike (subjectColor in
 * components/parent/v2/subjectTile.ts does this).
 *
 * Decorative: the subject name is always in the row text beside it, so the
 * tile is hidden from assistive technology.
 */

import { cn } from '@/lib/utils';
import { DsIcon } from './icons';

export type SubjectColor = 'green' | 'yellow' | 'orange' | 'sage';

export interface SubjectTileProps {
  /**
   * @deprecated No longer rendered (13 Dec 2026). Kept so callers that still
   * pass the subject code compile; it may be omitted.
   */
  code?: string;
  color?: SubjectColor;
  /** Pixel size of the square. Default 52. */
  size?: number;
  className?: string;
}

const COLORS: Record<SubjectColor, string> = {
  green: 'bg-brand',
  yellow: 'bg-accent-yellow',
  orange: 'bg-accent-orange',
  sage: 'bg-on-ink-muted',
};

export function SubjectTile({
  color = 'green',
  size = 52,
  className,
}: SubjectTileProps) {
  // The glyph scales with the tile: 24px on the default 52px tile, never below
  // 16px on the small tiles used in lists.
  const glyph = Math.max(16, Math.round(size * 0.46));
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className={cn(
        'inline-flex flex-none items-center justify-center rounded-ds-sm text-ink',
        COLORS[color],
        className
      )}
    >
      <DsIcon name="classes" size={glyph} weight="bold" />
    </span>
  );
}

export default SubjectTile;
