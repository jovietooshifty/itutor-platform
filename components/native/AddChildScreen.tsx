'use client';

/**
 * Add your child — Figma PO07 (64:8363), the step after a parent creates their
 * account in the app.
 *
 * How it maps to what iTutor can do today (the frame draws two things that do
 * not exist yet):
 * - "My child already uses iTutor / Enter the code from their app": there is no
 *   code. A parent links a child by EMAIL INVITE that the child accepts
 *   (/api/parent/invite-child), so this opens that form at /parent/children.
 * - "Make an account for my child": a parent cannot create the account; the
 *   child must already have a student account. So this shares the student
 *   sign-up link, and the parent invites them from Children once they are in.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CaretRight, Link as LinkIcon, UserPlus } from '@phosphor-icons/react';
import '@/components/ui/ds-tokens.css';
import { DS_ROOT_CLASS } from '@/components/ui';
import { cn } from '@/lib/utils';
import { SAFE_AREA_PADDING, SystemBarBackdrop } from '@/components/ui/SystemBars';
import { ULink } from '@/components/auth/v2/AuthKit';

/** Only same-origin paths, never a full URL. */
function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/parent/dashboard';
}

const OPTION =
  'flex min-h-[88px] w-full items-center gap-3 rounded-[10px] border-2 border-ink bg-surface-card px-4 text-left ' +
  'shadow-[0_4px_0_rgb(var(--ds-ink))] transition-[transform,box-shadow] duration-[90ms] active:translate-y-[2px] active:shadow-[0_2px_0_rgb(var(--ds-ink))] ' +
  'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-ink';

export default function AddChildScreen({ next }: { next: string | null }) {
  const router = useRouter();
  const [note, setNote] = useState<string | null>(null);
  const skipTo = safeNext(next);

  const shareSignupLink = async () => {
    const url = `${window.location.origin}/signup?role=student`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Join me on iTutor', text: 'Make a student account on iTutor so I can connect with you.', url });
        setNote('Once they have signed up, invite them from Your children.');
        return;
      }
      await navigator.clipboard.writeText(url);
      setNote('Link copied. Once they have signed up, invite them from Your children.');
    } catch {
      // A dismissed share sheet throws; that is not an error worth showing.
    }
  };

  return (
    <div className={cn(DS_ROOT_CLASS, SAFE_AREA_PADDING, 'flex min-h-[100dvh] flex-col bg-surface-page font-body text-ink')}>
      <SystemBarBackdrop className="bg-surface-page" />
      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col">
        <div className="flex h-[60px] shrink-0 items-center pl-1">
          <button
            type="button"
            onClick={() => router.back()}
            aria-label="Back"
            className="grid h-11 w-11 place-items-center rounded-full focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink"
          >
            <ArrowLeft size={22} weight="bold" aria-hidden />
          </button>
        </div>
        <main className="flex flex-1 flex-col gap-3 px-4 pb-6">
          <h1 className="font-display text-[32px] font-extrabold leading-[1.05] tracking-[-0.32px]">Add your child</h1>
          <p className="-mt-1 text-[16px] text-ink-muted">So you can approve lessons and see attendance.</p>

          <Link href="/parent/children" className={cn(OPTION, 'mt-2')}>
            <Tile>
              <LinkIcon size={22} weight="regular" aria-hidden />
            </Tile>
            <Words title="My child already uses iTutor" sub="Invite them by email to connect" />
            <CaretRight size={18} weight="bold" aria-hidden />
          </Link>

          <button type="button" onClick={shareSignupLink} className={OPTION}>
            <Tile>
              <UserPlus size={22} weight="regular" aria-hidden />
            </Tile>
            <Words title="My child needs an account" sub="Send them a link to sign up" />
            <CaretRight size={18} weight="bold" aria-hidden />
          </button>

          {note ? (
            <p role="status" className="rounded-[8px] bg-[#e2e7df] px-3 py-2 text-[14px]">
              {note}
            </p>
          ) : null}

          <div className="flex-1" />
          <div className="flex justify-center">
            <ULink onClick={() => router.replace(skipTo)}>Skip for now</ULink>
          </div>
        </main>
      </div>
    </div>
  );
}

const Tile = ({ children }: { children: React.ReactNode }) => (
  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] border-2 border-ink">{children}</span>
);

const Words = ({ title, sub }: { title: string; sub: string }) => (
  <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
    <span className="text-[17px] font-extrabold leading-[1.2]">{title}</span>
    <span className="text-[14px] leading-[18px] text-ink-muted">{sub}</span>
  </span>
);
