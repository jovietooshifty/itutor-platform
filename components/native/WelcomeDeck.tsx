'use client';

/**
 * The welcome screen, after the splash and before sign up or log in: a deck of
 * tutor cards that deals itself, each with a word from their subject, and a last
 * card that asks the visitor to start (see welcomeDeckMotion.ts).
 *
 * The tutors are real (cut from their class banners, public/brand/welcome).
 * Each must have agreed to appear before this ships.
 */

import { useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight } from '@phosphor-icons/react';
import '@/components/ui/ds-tokens.css';
import { DS_ROOT_CLASS } from '@/components/ui';
import { cn } from '@/lib/utils';
import { SAFE_AREA_PADDING } from '@/components/ui/SystemBars';
import { AuthButton, ULink } from '@/components/auth/v2/AuthKit';
import { INTRO_SEEN_KEY } from '@/lib/native/entry';
import { useDarkSystemBars } from '@/lib/native/systemBars';
import { deckCss } from './welcomeDeckMotion';

const INK = '#0d2318';
const CREAM = '#f2f4ef';

const TUTORS = [
  { photo: 'coutain', name: 'Mr. Coutain', subject: 'Spanish', level: 'CSEC', word: '¡Hola!', lang: 'es', size: 58, note: 'ser or estar?', background: '#32cc6e' },
  { photo: 'maloney', name: 'Miss Maloney', subject: 'Geography', level: 'CSEC', word: '10° N', size: 56, note: 'latitude, longitude', background: '#f5a524' },
  { photo: 'singh', name: 'Mrs. Singh', subject: 'Information Technology', level: 'CSEC', word: 'if, then, else', size: 36, note: '</>', background: '#ff8a66' },
  { photo: 'rampersad', name: 'Miss Rampersad', subject: 'Economics', level: 'CAPE', word: 'GDP', size: 60, note: 'supply meets demand', background: '#9ed8f5' },
];

/** The word that types itself out. */
const DECK_CSS = deckCss(TUTORS.findIndex((t) => t.subject === 'Information Technology'));

/** The deck is drawn on a board this size and scaled to the room it has. */
const BOARD_W = 390;
const BOARD_H = 442;
const MAX_SCALE = 1.1;

const CARD_BOX = 'absolute left-[35px] top-[54px] h-[388px] w-[320px] origin-top overflow-hidden rounded-[24px] border-8 border-[#f2f4ef] text-[#0d2318]';
const DISPLAY = 'font-display font-extrabold';

function useBoardScale() {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setScale(Math.min(MAX_SCALE, el.clientWidth / BOARD_W, el.clientHeight / BOARD_H));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, scale };
}

export default function WelcomeDeck() {
  const router = useRouter();
  const { ref, scale } = useBoardScale();
  useDarkSystemBars(INK);

  const leave = (to: string) => {
    try {
      window.localStorage.setItem(INTRO_SEEN_KEY, '1');
    } catch {
      /* private mode */
    }
    router.push(to);
  };

  return (
    // .ds-root paints the page cream, so the dark ground is set inline.
    <div className={cn(DS_ROOT_CLASS, SAFE_AREA_PADDING, 'h-[100dvh] overflow-hidden font-body')} style={{ backgroundColor: INK, color: CREAM }}>
      <style dangerouslySetInnerHTML={{ __html: DECK_CSS }} />
      <div className="wd-root mx-auto flex h-full w-full max-w-[440px] flex-col overflow-hidden">
        <div className="shrink-0 px-5 pt-[clamp(10px,1.8vh,18px)]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/itutor-logo-on-dark.png" alt="iTutor" width={117} height={28} className="block h-7 w-[117px] object-contain object-left" />
          <h1 className={cn(DISPLAY, 'mt-3 text-[clamp(34px,11.6vw,46px)] leading-[1.06] tracking-[-0.025em] text-[#f2f4ef]')}>Pick your tutor.</h1>
          <p className="mt-1 text-[17px] leading-6 text-[#c3d3c8]">SEA, CSEC and CAPE, live online.</p>
        </div>

        <div ref={ref} className="relative my-2 min-h-0 flex-1">
          <ul
            aria-label="Some of our tutors"
            className="absolute left-1/2 top-1/2 m-0 list-none p-0"
            style={{ width: BOARD_W, height: BOARD_H, transform: `translate(-50%, -50%) scale(${scale})` }}
          >
            {TUTORS.map((t, i) => (
              <li key={t.photo} className={cn('wd-card', `wd-card${i}`, CARD_BOX, 'bg-[#f2f4ef]')} style={{ zIndex: TUTORS.length + 1 - i }}>
                <div className="relative h-[284px] overflow-hidden rounded-[16px]" style={{ background: t.background }}>
                  <span className="absolute left-[10px] top-[10px] rounded-[6px] bg-[#0d2318] px-[9px] py-[3px] text-[12px] font-extrabold tracking-[0.08em] text-[#f2f4ef]">
                    {t.level}
                  </span>
                  <span
                    lang={t.lang}
                    className={cn(DISPLAY, 'absolute inset-x-0 top-9 flex h-[62px] items-center justify-center whitespace-nowrap tracking-[-0.02em]')}
                    style={{ fontSize: t.size }}
                  >
                    <span className={`wd-word${i} inline-block`}>{t.word}</span>
                  </span>
                  <span className="absolute left-[68px] top-[104px] block">
                    <Headshot photo={t.photo} size={168} ring={5} />
                  </span>
                  <span
                    className={`wd-note${i} absolute bottom-[10px] right-[10px] whitespace-nowrap rounded-[8px] border-2 border-[#0d2318] bg-white px-3 py-[6px] text-[15px] font-extrabold leading-5`}
                    style={{ rotate: '-4deg' }}
                  >
                    {t.note}
                  </span>
                </div>
                <div className="px-[10px] pt-[10px]">
                  <span className={cn(DISPLAY, 'block whitespace-nowrap text-[28px] leading-8 tracking-[-0.015em]')}>{t.name}</span>
                  <span className="block text-[17px] leading-6 text-[#4f6157]">{t.subject}</span>
                </div>
              </li>
            ))}
            <li className={cn('wd-cta', CARD_BOX, 'bg-[#32cc6e]')} style={{ zIndex: 1 }}>
              <h2 className={cn('wd-ask', DISPLAY, 'm-0 px-[18px] pt-[22px] text-[50px] leading-[50px] tracking-[-0.03em] text-[#0d2318]')}>
                Ready for
                <br />
                class?
              </h2>
              <div className="flex px-[18px] pt-[22px]" aria-hidden>
                {TUTORS.map((t, i) => (
                  <span key={t.photo} className={cn(`wd-face${i} block`, i > 0 && '-ml-3')}>
                    <Headshot photo={t.photo} size={70} ring={3} />
                  </span>
                ))}
              </div>
              <div className="px-[18px] pt-6 text-[18px] font-extrabold leading-[25px]">
                <p className="wd-way1 m-0">Join a group or book 1:1.</p>
                <p className="wd-way2 m-0 mt-[10px]">
                  Build a streak,
                  <br />
                  one class a week.
                </p>
              </div>
            </li>
          </ul>
        </div>

        <div className="shrink-0 px-5 pb-[clamp(6px,1.6vh,18px)]">
          <div aria-hidden className="mb-4 flex gap-[6px]">
            {[...TUTORS, null].map((t, n) => (
              <span key={n} className="h-1 overflow-hidden rounded-[2px] bg-[#234132]" style={{ flex: t ? 1 : 2 }}>
                <span className={`wd-bar${n} block h-1 origin-left bg-[#32cc6e]`} />
              </span>
            ))}
          </div>
          <div className="wd-pulse">
            <AuthButton
              tone="student"
              onClick={() => leave('/signup')}
              className="h-[58px] rounded-[12px] text-[18px] shadow-[0_4px_0_#05110b] focus-visible:outline-[#f2f4ef] active:shadow-[0_2px_0_#05110b]"
            >
              <span className="grid">
                <Label className="wd-before">Get started</Label>
                <Label className="wd-after">Find my tutor</Label>
              </span>
            </AuthButton>
          </div>
          <div className="flex justify-center pt-1">
            <ULink onClick={() => leave('/login')} className="text-[#f2f4ef]">
              Log in
            </ULink>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Both labels share one cell, so the button is the same size whichever shows. */
function Label({ className, children }: { className: string; children: string }) {
  return (
    <span className={cn('col-start-1 row-start-1 flex items-center justify-center gap-[10px]', className)}>
      {children}
      <ArrowRight size={20} weight="bold" aria-hidden />
    </span>
  );
}

/** `size` includes the white ring. */
function Headshot({ photo, size, ring }: { photo: string; size: number; ring: number }) {
  return (
    <span className="block overflow-hidden rounded-full border-solid border-white bg-[#f2f4ef]" style={{ width: size, height: size, borderWidth: ring }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/brand/welcome/${photo}.webp`} alt="" draggable={false} className="block h-full w-full object-cover" />
    </span>
  );
}
