'use client';

/**
 * PublicDocShell — the frame for the public reading pages the app links to:
 * Help and support (/help), Terms of Service (/terms), Privacy Policy
 * (/privacy).
 *
 * Owners (13 Dec 2026): those links opened the old marketing pages, with a
 * black header and a "Log In" button even for a signed-in person, no way back
 * to the app, and the phone's floating browser bar over the last lines. This
 * shell is the design system's light page instead:
 * - Signed in: the logo and a "Back to iTutor" link both go to the person's
 *   dashboard. No "Log in" anywhere.
 * - Signed out: the logo goes to the home page, and "Log in" sits on the right.
 * - While the session is still being checked, the right side stays empty
 *   rather than flashing "Log in" at someone who is signed in.
 * - Content ends with room for the bottom safe area and the browser bar.
 */

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { CaretLeft } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { useProfile } from '@/lib/hooks/useProfile';
import { roleHomeHref } from '@/lib/ui/roleHome';
import './ds-tokens.css';

export interface PublicDocShellProps {
  children: ReactNode;
  /** Content column width. Default 720px; 'wide' is 960px (Help's topic grid). */
  width?: 'reading' | 'wide';
  className?: string;
}

const FOOTER_LINKS = [
  { href: '/help', label: 'Help and support' },
  { href: '/terms', label: 'Terms of Service' },
  { href: '/privacy', label: 'Privacy Policy' },
];

export function PublicDocShell({ children, width = 'reading', className }: PublicDocShellProps) {
  const { profile, loading: profileLoading } = useProfile();
  // useProfile seeds itself from a localStorage cache on the client only, so
  // the first client render can differ from the server's. Hold the
  // signed-in-dependent bits back until mounted to keep hydration clean.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const loading = !mounted || profileLoading;
  const signedIn = mounted && Boolean(profile?.role);
  const home = signedIn ? roleHomeHref(profile?.role) : '/';

  return (
    <div className="ds-root min-h-screen min-h-dvh bg-surface-page font-body text-ink">
      <header className="ds-glass sticky top-0 z-10 bw-b-hair border-border bg-surface-page pt-[env(safe-area-inset-top,0px)]">
        <div className={cn('mx-auto flex h-14 w-full items-center justify-between gap-ds-3 px-ds-4', width === 'wide' ? 'max-w-[960px]' : 'max-w-[720px]')}>
          <Link
            href={home}
            aria-label={signedIn ? 'iTutor: back to your dashboard' : 'iTutor home'}
            className="-ml-ds-2 inline-flex h-11 min-w-11 items-center gap-ds-2 rounded-ds-sm px-ds-2 no-underline"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/itutor-mark.svg" alt="" width={30} height={26} className="block h-[26px] w-[30px]" />
          </Link>

          {signedIn ? (
            <Link
              href={home}
              className="ds-press inline-flex h-11 items-center gap-ds-1 rounded-ds-btn bw-hair border-ink bg-surface-card pl-ds-2 pr-ds-3 font-body text-[14px] font-extrabold text-ink no-underline"
            >
              <CaretLeft size={16} weight="bold" aria-hidden />
              Back to iTutor
            </Link>
          ) : loading ? (
            <span aria-hidden className="h-11" />
          ) : (
            <Link
              href="/login"
              className="ds-press inline-flex h-11 items-center rounded-ds-btn bg-brand px-ds-4 font-body text-[14px] font-extrabold text-ink no-underline"
            >
              Log in
            </Link>
          )}
        </div>
      </header>

      <main
        className={cn(
          'mx-auto w-full px-ds-4 pt-ds-5 pb-[calc(48px+env(safe-area-inset-bottom,0px))] md:pt-ds-8',
          width === 'wide' ? 'max-w-[960px]' : 'max-w-[720px]',
          className
        )}
      >
        {children}

        <footer className="mt-ds-8 flex flex-wrap gap-x-ds-4 gap-y-ds-1 bw-t-hair border-line-soft pt-ds-4">
          {FOOTER_LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="inline-flex min-h-11 items-center font-body text-[14px] font-bold text-ink-muted underline underline-offset-4"
            >
              {l.label}
            </Link>
          ))}
          <span className="inline-flex min-h-11 items-center text-[13px] text-ink-muted">
            © {new Date().getFullYear()} Astronova Technologies Ltd.
          </span>
        </footer>
      </main>
    </div>
  );
}

/** The page's large title block: eyebrow, H1, and the lines under it. */
export function DocTitle({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-ds-5">
      <h1 className="m-0 font-display text-[clamp(28px,7vw,40px)] font-extrabold leading-[1.1] text-ink">{title}</h1>
      {children ? <div className="mt-ds-2 flex flex-col gap-ds-1 text-[15px] leading-[22px] text-ink-muted">{children}</div> : null}
    </div>
  );
}

export default PublicDocShell;
