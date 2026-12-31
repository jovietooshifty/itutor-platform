'use client';

/**
 * The app's first screens, drawn from the Figma "Sign up and Log in" set
 * (student file rwytRx6xmRHf4AMzpxAznd):
 *
 *   OB01 splash       64:6549  white wordmark on forest, shown while the app wakes
 *   OB02 intro 1      64:6574  Caribbean tutors for SEA, CSEC and CAPE
 *   OB03 intro 2      64:6647  Join a class or book 1:1 lessons
 *   OB04 intro 3      64:6734  Build a streak, one class a week
 *
 * "Get started" goes to who's-joining (RO01, /signup) and "Log in" to LG01,
 * on every slide. The intro is shown on the FIRST launch only (INTRO_SEEN_KEY);
 * a later launch signed out goes straight to log in, as the OB01 note says
 * ("OB02 first launch, or Home if logged in").
 *
 * The art is the frames' own composition at 390px, scaled to the screen's
 * width, so the photo cards and stickers keep their relationship on any phone.
 * The names and numbers are illustrative, as the frames say. The people in the
 * photos are the design's placeholders and must be replaced with licensed
 * photos of real iTutor teachers before store release.
 */

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Check, Fire, VideoCamera, BookOpen } from '@phosphor-icons/react';
import '@/components/ui/ds-tokens.css';
import { DS_ROOT_CLASS } from '@/components/ui';
import { cn } from '@/lib/utils';
import { SAFE_AREA_PADDING } from '@/components/ui/SystemBars';
import { AuthButton, ULink } from '@/components/auth/v2/AuthKit';
import { INTRO_SEEN_KEY, INTRO_SHOWN_KEY } from '@/lib/native/entry';
import { CARD, FitArt, Sticker, Tag } from './IntroParts';

const SEAWEED = '#123217';
const SPLASH_MS = 1100;

export default function AppIntro() {
  const router = useRouter();
  const [phase, setPhase] = useState<'splash' | 'intro'>('splash');

  // Skipping to log in is for a fresh launch only. Coming here again, by a Back
  // button, is someone asking for the slides: show them, with no splash.
  useLayoutEffect(() => {
    let again = false;
    try {
      again =
        new URLSearchParams(window.location.search).has('intro') ||
        window.sessionStorage.getItem(INTRO_SHOWN_KEY) === '1';
    } catch {
      /* private mode */
    }
    if (again) {
      setPhase('intro');
      return;
    }
    const t = window.setTimeout(() => {
      let seen = false;
      try {
        window.sessionStorage.setItem(INTRO_SHOWN_KEY, '1');
        seen = window.localStorage.getItem(INTRO_SEEN_KEY) === '1';
      } catch {
        /* private mode: show the intro */
      }
      if (seen) router.replace('/login');
      else setPhase('intro');
    }, SPLASH_MS);
    return () => window.clearTimeout(t);
  }, [router]);

  if (phase === 'splash') return <Splash />;
  return <Intro />;
}

/* ─── OB01 ─── */

function Splash() {
  return (
    <div
      className={cn(DS_ROOT_CLASS, 'flex min-h-[100dvh] items-center justify-center')}
      style={{ background: SEAWEED }}
      role="status"
      aria-label="iTutor is loading"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/itutor-logo-on-dark.png" alt="iTutor" width={196} height={47} className="block h-[47px] w-[196px] object-contain" />
    </div>
  );
}

/* ─── OB02-OB04 ─── */

const SLIDES = [
  { id: 'tutors', title: ['Caribbean', 'tutors for SEA,', 'CSEC and CAPE'], Art: ArtTutors },
  { id: 'classes', title: ['Join a class or', 'book 1:1 lessons'], Art: ArtClasses },
  { id: 'streaks', title: ['Build a streak,', 'one class a', 'week'], Art: ArtStreaks },
] as const;

function Intro() {
  const router = useRouter();
  const scroller = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    setIndex(Math.round(el.scrollLeft / el.clientWidth));
  }, []);

  const leave = (to: string) => {
    try {
      window.localStorage.setItem(INTRO_SEEN_KEY, '1');
    } catch {
      /* private mode */
    }
    router.push(to);
  };

  return (
    <div className={cn(DS_ROOT_CLASS, SAFE_AREA_PADDING, 'flex h-[100dvh] flex-col bg-brand font-body text-ink')}>
      <div className="mx-auto flex h-full w-full max-w-[440px] flex-col">
        {/* The slides swipe; the dots and buttons below are the same on all three. */}
        <div
          ref={scroller}
          onScroll={onScroll}
          className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="region"
          aria-roledescription="carousel"
          aria-label="Welcome to iTutor"
        >
          {SLIDES.map(({ id, title, Art }, i) => (
            <section
              key={id}
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${SLIDES.length}`}
              className="flex h-full w-full shrink-0 snap-center flex-col overflow-y-auto overflow-x-hidden"
            >
              <FitArt>
                <Art />
              </FitArt>
              <h1 className="px-5 pt-[10px] font-display text-[35px] font-extrabold leading-[36.4px] tracking-[-0.35px] text-ink">
                {title.map((line) => (
                  <span key={line} className="block">
                    {line}
                  </span>
                ))}
              </h1>
            </section>
          ))}
        </div>

        <div className="shrink-0 px-5 pb-[22px] pt-3">
          <div className="flex items-center gap-[6px]" role="tablist" aria-label="Slide">
            {SLIDES.map(({ id }, i) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={i === index}
                aria-label={`Slide ${i + 1}`}
                onClick={() => scroller.current?.scrollTo({ left: i * scroller.current.clientWidth, behavior: 'smooth' })}
                className={cn(
                  'h-[10px] rounded-[5px] border-2 border-ink p-0 transition-[width,background-color] duration-200',
                  i === index ? 'w-[28px] bg-ink' : 'w-[10px] bg-transparent'
                )}
              />
            ))}
          </div>
          <div className="pt-[22px]">
            <AuthButton tone="ink" onClick={() => leave('/signup')}>
              Get started
              <ArrowRight size={20} weight="bold" aria-hidden />
            </AuthButton>
          </div>
          <div className="flex justify-center pt-[10px]">
            <ULink onClick={() => leave('/login')}>Log in</ULink>
          </div>
        </div>
      </div>
    </div>
  );
}

/* eslint-disable @next/next/no-img-element */

/** OB02 64:6574 */
function ArtTutors() {
  return (
    <>
      <div className={cn(CARD, 'left-[20px] top-[56px] w-[182px]')}>
        <div className="h-[236px] w-full overflow-hidden">
          <img src="/brand/app/ramdeen.jpg" alt="" className="block h-full max-w-none" style={{ width: '150.66%', marginLeft: '-25.33%' }} />
        </div>
        <div className="flex flex-col gap-[6px] border-t-2 border-ink px-[11px] pb-[11px] pt-[9px]">
          <span className="text-[16px] font-extrabold">Mr Ramdeen</span>
          <span className="self-start"><Tag tone="orange">TUTOR</Tag></span>
        </div>
      </div>
      <div className={cn(CARD, 'left-[218px] top-[106px] w-[152px]')}>
        <div className="h-[140px] w-full overflow-hidden">
          <img src="/brand/app/maloney.jpg" alt="" className="block w-full max-w-none" style={{ height: '105.71%', marginTop: '-1.14%' }} />
        </div>
        <div className="flex flex-col gap-[6px] border-t-2 border-ink px-[11px] pb-[11px] pt-[9px]">
          <span className="text-[16px] font-extrabold">Ms Maloney</span>
          <span className="self-start"><Tag>GEOGRAPHY</Tag></span>
        </div>
      </div>
      <Sticker className="left-[148px] top-[26px] bg-[#f5a524]" rotate={-6}>38 TUTORS</Sticker>
      <div className={cn(CARD, 'left-[92px] top-[380px] flex w-[270px] items-center gap-3 px-3 py-[10px] shadow-[0_4px_0_#123217]')}>
        <img src="/brand/app/tamara.jpg" alt="" className="h-12 w-12 shrink-0 rounded-full border-2 border-ink object-cover" />
        <span className="flex min-w-0 flex-col gap-[2px]">
          <span className="truncate text-[16px] font-extrabold">Tamara Rampersad</span>
          <span className="truncate text-[14px] text-ink-muted">CAPE &amp; CSEC Economics</span>
        </span>
      </div>
    </>
  );
}

/** OB03 64:6647 */
function ArtClasses() {
  return (
    <>
      <div className="absolute left-[20px] top-[44px] w-[276px] overflow-hidden rounded-[10px] border-2 border-ink bg-[#123217] shadow-[0_4px_0_#05110b]">
        <div className="h-[124px] w-full overflow-hidden border-b-2 border-ink">
          <img src="/brand/app/class-laptop.jpg" alt="" className="block w-full max-w-none" style={{ height: '136%', marginTop: '-14.4%' }} />
        </div>
        <div className="flex flex-col gap-[10px] p-3">
          <div className="flex items-center justify-between gap-3">
            <span className="whitespace-nowrap text-[16px] font-extrabold text-white">CSEC Geography</span>
            <Tag tone="brand">GROUP CLASS</Tag>
          </div>
          <span className="text-[14px] text-[#c3d3c8]">Ms Maloney · Thu · 6:30 PM</span>
          <div className="flex gap-[6px]">
            {[['04', 'DAYS'], ['06', 'HRS'], ['40', 'MIN']].map(([n, u]) => (
              <div key={u} className="flex flex-1 flex-col gap-[2px] rounded-[6px] bg-[#17402a] px-2 py-[7px]">
                <span className="font-display text-[22px] font-extrabold leading-[22px] tracking-[-0.22px] text-[#f5a524]">{n}</span>
                <span className="text-[10px] font-bold tracking-[0.8px] text-[#c3d3c8]">{u}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className={cn(CARD, 'left-[52px] top-[336px] flex w-[320px] shadow-[0_4px_0_#123217]')}>
        <div className="h-[102px] w-[104px] shrink-0 overflow-hidden border-r-2 border-ink">
          <img src="/brand/app/lesson-1to1.jpg" alt="" className="block w-full max-w-none" style={{ height: '101.96%', marginTop: '-0.59%' }} />
        </div>
        <div className="flex flex-col justify-center gap-1 px-[14px] py-3">
          <span className="self-start"><Tag tone="orange">1:1</Tag></span>
          <span className="whitespace-nowrap text-[16px] font-extrabold">Economics with Tamara</span>
          <span className="flex items-end whitespace-nowrap tracking-[-0.17px]">
            <span className="font-display text-[17px] font-extrabold">TT$100</span>
            <span className="text-[13px] font-bold text-ink-muted">/hr</span>
          </span>
        </div>
      </div>
    </>
  );
}

/** OB04 64:6734 */
function ArtStreaks() {
  return (
    <>
      <div className={cn(CARD, 'left-[20px] top-[60px] flex w-[304px] flex-col gap-3 p-[14px]')}>
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] bg-[#e8613a] text-ink">
            <Fire size={24} weight="bold" />
          </span>
          <span className="flex min-w-0 flex-col gap-[2px]">
            <span className="font-display text-[20px] font-extrabold leading-tight tracking-[-0.2px]">3-week streak</span>
            <span className="text-[14px] text-ink-muted">Join a class next week</span>
          </span>
        </div>
        <div className="flex gap-[6px]">
          {[0, 1, 2].map((n) => (
            <span key={n} className="flex h-[26px] flex-1 items-center justify-center rounded-[4px] bg-[#e8613a]">
              <Fire size={14} weight="bold" />
            </span>
          ))}
          <span className="h-[26px] flex-1 rounded-[4px] border-2 border-ink" />
          {[0, 1, 2, 3].map((n) => (
            <span key={n} className="h-[26px] flex-1 rounded-[4px] border-2 border-dashed border-[#c5ccc1]" />
          ))}
        </div>
      </div>
      <div className={cn(CARD, 'left-[52px] top-[208px] flex w-[320px] flex-col gap-[10px] overflow-hidden px-[14px] pb-[2px] pt-[14px] shadow-[0_4px_0_#123217]')}>
        <div className="flex items-baseline justify-between font-display font-extrabold">
          <span className="text-[20px] tracking-[-0.2px]">Quests</span>
          <span className="text-[15px] tracking-[-0.15px]">1 / 3</span>
        </div>
        <div className="flex gap-1">
          <span className="h-2 flex-1 rounded-[2px] bg-[#f5a524]" />
          <span className="h-2 flex-1 rounded-[2px] bg-[#e2e7df]" />
          <span className="h-2 flex-1 rounded-[2px] bg-[#e2e7df]" />
        </div>
        <div className="flex min-h-[54px] items-center gap-3 py-[7px]">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] border-2 border-dashed border-[#c5ccc1] text-ink-muted">
            <BookOpen size={20} weight="regular" />
          </span>
          <span className="min-w-0 flex-1 text-[15px] font-extrabold text-ink-muted">Add your subjects</span>
          <Tag tone="orange">DONE</Tag>
        </div>
        <div className="flex min-h-[54px] items-center gap-3 border-t border-[#e7ebe4] py-[6.5px]">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] border-2 border-ink">
            <VideoCamera size={20} weight="regular" />
          </span>
          <span className="min-w-0 flex-1 text-[15px] font-extrabold">Join your first class</span>
          <span className="inline-flex items-center rounded-[4px] border border-ink px-2 py-[3px] text-[12px] font-extrabold tracking-[0.72px]">NEXT</span>
        </div>
      </div>
      <Sticker className="left-[262px] top-[34px] bg-[#f5a524]" rotate={5}>
        <Fire size={14} weight="bold" />+1 WEEK
      </Sticker>
      <div className="absolute left-[20px] top-[396px] flex w-[250px] items-center gap-3 rounded-[10px] border-2 border-ink bg-[#123217] px-3 py-[10px] shadow-[0_4px_0_#05110b]">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#32d270] text-[#123217]">
          <Check size={20} weight="bold" />
        </span>
        <span className="flex min-w-0 flex-col gap-[2px]">
          <span className="text-[15px] font-extrabold text-white">Class done</span>
          <span className="text-[13px] text-[#c3d3c8]">+1 week on your streak</span>
        </span>
      </div>
    </>
  );
}
