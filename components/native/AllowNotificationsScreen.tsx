'use client';

/**
 * Never miss a class — Figma OB11 (64:7786).
 *
 * The explanation that comes BEFORE the system's own permission dialog. "Allow
 * notifications" raises that dialog; "Not now" skips it. Either way the answer
 * is remembered (NOTIFY_ASKED_KEY) so the app does not nag, and the person goes
 * on to where they were headed.
 *
 * The notifications drawn above are the kinds the app really sends: a class
 * starting, a tutor's message, a streak reminder. The names and times in them
 * are illustrative, as in the frame.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, Fire } from '@phosphor-icons/react';
import '@/components/ui/ds-tokens.css';
import { DS_ROOT_CLASS } from '@/components/ui';
import { cn } from '@/lib/utils';
import { SystemBarBackdrop } from '@/components/ui/SystemBars';
import { AuthButton, ULink } from '@/components/auth/v2/AuthKit';
import { NOTIFY_ASKED_KEY } from '@/lib/native/entry';
import { askForPushPermission } from '@/lib/native/push';

/** Only same-origin paths, never a full URL. */
function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

export default function AllowNotificationsScreen({ next }: { next: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const finish = () => {
    try {
      window.localStorage.setItem(NOTIFY_ASKED_KEY, '1');
    } catch {
      /* private mode */
    }
    // replace, so Back from the dashboard does not return to this prompt.
    router.replace(safeNext(next));
  };

  const allow = async () => {
    setBusy(true);
    try {
      await askForPushPermission();
    } finally {
      finish();
    }
  };

  return (
    <div className={cn(DS_ROOT_CLASS, 'flex min-h-[100dvh] flex-col bg-surface-page pb-[env(safe-area-inset-bottom,0px)] font-body text-ink')}>
      <SystemBarBackdrop className="bg-surface-page" topClassName="bg-brand" />
      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col">
        <div className="flex min-h-[44dvh] flex-col justify-center gap-3 border-b-2 border-ink bg-brand px-5 pb-6 pt-[calc(24px+env(safe-area-inset-top,0px))]" aria-hidden>
          <Notification className="mr-6" time="now" title="Class starts in 15 min" body="CSEC Geography with Ms Maloney">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-[#123217]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/itutor-mark.svg" alt="" className="block h-[19px] w-[22px]" />
            </span>
          </Notification>
          <Notification className="ml-6" time="1h" title="Tamara Rampersad" body="Saturday at 10 works. See you then!">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/app/tamara.jpg" alt="" className="h-10 w-10 shrink-0 rounded-full border-2 border-ink object-cover" />
          </Notification>
          <Notification className="ml-[10px] mr-[14px]" time="Mon" title="Keep your streak" body="Join a class this week to make it 4 weeks.">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-[#e8613a]">
              <Fire size={20} weight="bold" />
            </span>
          </Notification>
        </div>

        <main className="flex flex-1 flex-col gap-[11px] px-5 pb-[22px] pt-7">
          <h1 className="font-display text-[32px] font-extrabold leading-[33.6px] tracking-[-0.32px]">
            Never miss a
            <br />
            class
          </h1>
          <p className="text-[17px] leading-[23.8px] text-ink-muted">
            We&apos;ll remind you before class starts and tell you when your tutor replies.
          </p>
          <div className="flex-1" />
          <AuthButton tone="ink" onClick={allow} busy={busy}>
            <Bell size={20} weight="bold" aria-hidden />
            Allow notifications
          </AuthButton>
          <div className="flex justify-center">
            <ULink onClick={finish}>Not now</ULink>
          </div>
        </main>
      </div>
    </div>
  );
}

function Notification({
  className,
  time,
  title,
  body,
  children,
}: {
  className?: string;
  time: string;
  title: string;
  body: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn('flex items-start gap-3 rounded-[10px] border-2 border-ink bg-surface-card p-3', className)}>
      {children}
      <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <div className="flex items-start justify-between gap-3">
          <span className="text-[15px] font-extrabold">{title}</span>
          <span className="shrink-0 text-[13px] text-ink-muted">{time}</span>
        </div>
        <span className="text-[14px] leading-[18.9px]">{body}</span>
      </div>
    </div>
  );
}
