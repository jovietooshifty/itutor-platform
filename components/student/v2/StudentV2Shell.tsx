'use client';

/**
 * StudentV2Shell — the new student app's chrome (Figma `rwytRx6xmRHf4AMzpxAznd`,
 * 25 Oct core screens, section 2:2705).
 *
 * Four tabs: Home · Explore · Classes · Messages (Messages moved out of the
 * header into the tab bar, owner, 16 Dec 2026, and carries the unread count). The core frames drew a fourth,
 * Billing; the owner moved it into Settings on 13 Dec 2026 (the route,
 * /student/subscriptions, is unchanged). The old StudentShell had six (My
 * Bookings, Subscriptions and Rewards on top); the approved student
 * SCREEN_MAP folds My Bookings into Classes and moves Rewards to the credits
 * pill in the header.
 *
 * TABS ARE ROUTES, as in ParentV2Shell: `active` comes from the pathname, so a
 * deep link highlights the right tab without the page saying so.
 *
 * Header: search (→ Explore; not drawn on Explore itself), bell (→ Notifications, red dot when anything is
 * unread), and the avatar (→ Settings, the frames have no account sheet for
 * students). The gift icon (→ Rewards) is permanent since the 21 Nov 2026
 * sprint and shows the balance when there is one; see CreditsGiftButton.
 *
 * This shell does NOT replace StudentShell for every page. app/student/layout
 * only steps aside for routes that have a new screen (see StudentLayoutSwitch);
 * every other student page keeps the old shell until its flow is built.
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { NewUiShell, type NavItem } from '@/components/ui';
import { useProfile } from '@/lib/hooks/useProfile';
import { useUnreadMessages } from '@/lib/messaging/useUnreadMessages';
import { supabase } from '@/lib/supabase/client';
import { CreditsGiftButton } from '@/components/ui/CreditsGiftButton';
import { parentInitials } from '@/components/parent/v2/initials';
import { NotificationsPopover, prefersNotificationsPopover } from '@/components/ui/NotificationsPopover';

// Loaded on first open only; the panel is not part of every page's bundle.
const StudentNotificationsV2 = dynamic(() => import('./StudentNotificationsV2'), { ssr: false });

// The old shell registered the push token; the new one has to as well, or a
// student on the new UI silently stops getting class reminders.
const StudentLevelCheck = dynamic(() => import('./StudentLevelCheck').then((m) => m.StudentLevelCheck), {
  ssr: false,
});

const PushTokenRegistrar = dynamic(() => import('@/components/push/PushTokenRegistrar'), {
  ssr: false,
});

// Billing left the tab bar (owner, 13 Dec 2026): it is a row in Settings now,
// still at /student/subscriptions. That route keeps working; on it no tab is
// highlighted, as on any other Settings screen.
const TABS: Array<NavItem & { href: string }> = [
  { id: 'home', label: 'Home', icon: 'home', href: '/student/dashboard' },
  { id: 'explore', label: 'Explore', icon: 'explore', href: '/student/find-tutors' },
  { id: 'classes', label: 'Classes', icon: 'classes', href: '/student/classes' },
  { id: 'messages', label: 'Messages', icon: 'messages', href: '/student/messages' },
];

/** Explore has its own "Subject or tutor" search field, so the header's search
 *  icon (which only leads to Explore) is dropped there (owner, 13 Dec 2026). */
function headerActionsFor(pathname: string | null): Array<'search' | 'chat' | 'bell'> {
  return pathname === '/student/find-tutors' ? ['bell'] : ['search', 'bell'];
}

function activeFromPath(pathname: string | null): string | undefined {
  if (!pathname) return undefined;
  // Class pages for a class not yet joined live under /student/explore.
  if (pathname.startsWith('/student/explore/')) return 'explore';
  const match = [...TABS]
    .sort((a, b) => b.href.length - a.href.length)
    .find((t) => pathname === t.href || pathname.startsWith(`${t.href}/`));
  return match?.id;
}

export interface StudentV2ShellProps {
  children: ReactNode;
  nav?: boolean;
  header?: boolean;
  width?: 'reading' | 'wide';
  /** Header title once scrolled, from md up. Defaults to the current tab's name. */
  title?: string;
  /** See NewUiShell's bottomBar. */
  bottomBar?: ReactNode;
}

export default function StudentV2Shell({
  children,
  nav = true,
  header = true,
  width = 'reading',
  title,
  bottomBar,
}: StudentV2ShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { profile } = useProfile();
  const [unread, setUnread] = useState(false);
  const unreadMessages = useUnreadMessages(profile?.id, pathname);
  // Large screens: the bell opens a popup instead of the page (NotificationsPopover).
  const [notifOpen, setNotifOpen] = useState(false);
  const closeNotif = useCallback(() => setNotifOpen(false), []);
  const onUnreadChange = useCallback((n: number) => setUnread(n > 0), []);

  useEffect(() => {
    if (!profile?.id) return;
    let cancelled = false;
    (async () => {
      // Own rows only (RLS). A chrome dot is not worth an error state: on any
      // failure it stays off rather than inventing a notification.
      const { count } = await supabase
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', profile.id)
        // `is_read`, not `read`: the column the table actually has.
        .eq('is_read', false);
      if (!cancelled) setUnread((count ?? 0) > 0);
    })();
    return () => {
      cancelled = true;
    };
  }, [profile?.id, pathname]);

  const active = activeFromPath(pathname);
  const items: NavItem[] = TABS.map((t) =>
    t.id === 'messages' ? { ...t, count: unreadMessages } : t
  );

  return (
    <>
      {profile?.id ? <PushTokenRegistrar /> : null}
      <NewUiShell
        active={active}
        title={title ?? TABS.find((t) => t.id === active)?.label}
        items={items}
        nav={nav}
        header={header}
        width={width}
        bottomBar={bottomBar}
        unread={unread}
        initials={parentInitials(profile)}
        // The chip showed initials only, even with a photo on the account
        // (Liam, 6 Dec 2026).
        avatarUrl={profile?.avatar_url ?? null}
        headerActions={headerActionsFor(pathname)}
        headerExtra={<CreditsGiftButton href="/student/rewards" enabled={Boolean(profile?.id)} />}
        onHeaderAction={(action) => {
          if (action === 'bell') {
            if (prefersNotificationsPopover() && pathname !== '/student/notifications') setNotifOpen((o) => !o);
            else router.push('/student/notifications');
          }
          if (action === 'search') router.push('/student/find-tutors');
          if (action === 'chat') router.push('/student/messages');
        }}
        onAccount={() => router.push('/student/settings')}
        onSelect={(id) => {
          const tab = TABS.find((t) => t.id === id);
          if (tab) router.push(tab.href);
        }}
        logo={
          /* eslint-disable-next-line @next/next/no-img-element */
          // The student frames draw the mark alone (2:456, 30x26), not the
          // wordmark the parent header uses. Exported from the frame.
          <img
            src="/brand/itutor-mark.svg"
            alt="iTutor"
            width={30}
            height={26}
            className="block h-[26px] w-[30px]"
          />
        }
        sideLogo={
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src="/brand/itutor-logo-on-dark.png"
            alt="iTutor"
            width={108}
            height={36}
            className="block h-9 w-auto"
          />
        }
        sideMark={
          <span className="block h-9 w-[36px] overflow-hidden" aria-label="iTutor" role="img">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/brand/itutor-logo-on-dark.png"
              alt=""
              width={108}
              height={36}
              className="block h-9 w-auto max-w-none"
            />
          </span>
        }
      >
        {children}
      </NewUiShell>
      <StudentLevelCheck />
      <NotificationsPopover open={notifOpen} onClose={closeNotif}>
        {notifOpen ? <StudentNotificationsV2 variant="panel" onUnreadChange={onUnreadChange} /> : null}
      </NotificationsPopover>
    </>
  );
}
