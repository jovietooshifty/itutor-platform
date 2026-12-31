'use client';

/**
 * The pieces the app's intro art is composed from: the 390 x 466 board that is
 * scaled to the screen, the photo-card shell, the tag and the tilted sticker
 * (Figma OB02-OB04 and TO01).
 */

import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/** One slide of art is drawn on a 390 x 466 board and scaled to fit. */
export const ART_W = 390;
export const ART_H = 466;

/** Art never shrinks past this; on a screen that short the slide scrolls. */
const MIN_SCALE = 0.55;

/**
 * Draws children on the 390 x 466 board, scaled down to the column's width and,
 * on a short screen, to what the headline underneath leaves over: the system
 * bars take room too, and the last line was being cut off.
 */
export function FitArt({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [{ scale, left }, setFit] = useState({ scale: 1, left: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    const slide = el?.parentElement;
    if (!el || !slide) return;
    const headline = el.nextElementSibling as HTMLElement | null;
    const fit = () => {
      const byWidth = Math.min(1, el.clientWidth / ART_W);
      const byHeight = (slide.clientHeight - (headline?.offsetHeight ?? 0)) / ART_H;
      const next = Math.max(MIN_SCALE, Math.min(byWidth, byHeight));
      // Keep the art centred when height, not width, is what shrank it.
      setFit({ scale: next, left: next < byWidth ? (el.clientWidth - ART_W * next) / 2 : 0 });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    ro.observe(slide);
    if (headline) ro.observe(headline);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className="relative w-full shrink-0 overflow-hidden" style={{ height: ART_H * scale }} aria-hidden>
      <div className="absolute top-0 origin-top-left" style={{ left, width: ART_W, height: ART_H, transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}

export const CARD = 'absolute overflow-hidden rounded-[10px] border-2 border-ink bg-surface-card';

export function Tag({ children, tone = 'ink' }: { children: React.ReactNode; tone?: 'ink' | 'orange' | 'brand' }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center whitespace-nowrap rounded-[4px] px-2 py-[3px] text-[12px] font-extrabold leading-[16px] tracking-[0.72px]',
        tone === 'orange' && 'bg-[#f5a524] text-ink',
        tone === 'ink' && 'bg-[#123217] text-[#32d270]',
        tone === 'brand' && 'bg-[#32d270] text-[#123217]'
      )}
    >
      {children}
    </span>
  );
}

export function Sticker({ children, className, rotate }: { children: React.ReactNode; className: string; rotate: number }) {
  return (
    <span
      className={cn(
        'absolute inline-flex items-center gap-[6px] rounded-[6px] border-2 border-ink px-[10px] py-[6px] text-[13px] font-black tracking-[0.78px] text-ink',
        className
      )}
      style={{ transform: `rotate(${rotate}deg)` }}
    >
      {children}
    </span>
  );
}

