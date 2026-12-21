'use client';

/**
 * ParentV2Shell — the new parent app's chrome.
 *
 * Wraps `NewUiShell` with five tabs (Home · Explore · Classes · Messages ·
 * Account; Billing became half of Classes on 13 Dec 2026) and wires them to
 * routes. It does not touch `ParentShell`, which still renders the old
 * dark app for everyone the flag is off for.
 *
 * TABS ARE ROUTES, NOT STATE. Each tab pushes a URL, so the back button, a
 * refresh and a shared link all behave. `active` is derived from the pathname
 * rather than held in state, which means a deep link into /parent/billing
 * highlights Classes (Billing is half of that tab) without the page saying so.
 *
 * THE BILLING DOT. SCREEN_MAP logic row 5 makes the bottom-nav badge one of the
 * two entry points into Fix failed payment, so it is driven by the real
 * `/api/parent/attention` feed rather than a prop a page might forget to pass.
 * It is fetched once here instead of in every screen.
 *
 * Header and tab bar are shown here because every screen in the Main tabs flow
 * is a main page. Detail pages and flows pass `nav={false}` per the Figma
 * files.
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { NewUiShell, type NavItem } from '@/components/ui';
import ParentAccountSheet from '@/components/parent/v2/ParentAccountSheet';
import { useProfile } from '@/lib/hooks/useProfile';
import { useUnreadMessages } from '@/lib/messaging/useUnreadMessages';
import { supabase } from '@/lib/supabase/client';
import { NotificationsPopover, prefersNotificationsPopover } from '@/components/ui/NotificationsPopover';
import { CreditsGiftButton } from '@/components/ui/CreditsGiftButton';

// Loaded on first open only.
const ParentNotificationsV2 = dynamic(() => import('./ParentNotificationsV2'), { ssr: false });

const TABS: Array<NavItem & { href: string }> = [
  { id: 'home', label: 'Home', icon: 'home', href: '/parent/dashboard' },
  { id: 'explore', label: 'Explore', icon: 'explore', href: '/parent/classes' },
  // Classes and Billing are ONE tab now (owner, 12 Dec 2026 sprint, P8): a
  // class row and its billing row were the same class twice. The tab lands on
  // the class list; Billing is the second half of the switch at the top of
  // both screens (ClassesBillingSwitch), so /parent/billing keeps this tab lit.
  // The old /parent/subscriptions and /parent/approvals both redirect here.
  { id: 'classes', label: 'Classes', icon: 'classes', href: '/parent/my-classes' },
  // The slot Billing freed. Same icon as the tutor's Messages tab.
  { id: 'messages', label: 'Messages', icon: 'messages', href: '/parent/messages' },
  // QA handoff §1: the fifth tab is ACCOUNT and it lands on Settings, which
  // is now a tab root (nav shown, no back link). Profile is one row inside
  // it. The person icon is the Figma tab bar's.
  { id: 'account', label: 'Account', icon: 'profile', href: '/parent/settings' },
];

/**
 * Everything the Settings screen leads to belongs to the Account tab, so it
 * stays highlighted on the way down: Profile, the settings sub-screens, Help,
 * the household pages and the three unframed extras Settings links to.
 */
const ACCOUNT_PREFIXES = [
  '/parent/settings',
  '/parent/profile',
  '/parent/help',
  '/parent/children',
  '/parent/calendar',
  '/parent/feedback',
  '/parent/rewards',
];

const under = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

function activeFromPath(pathname: string | null): string | undefined {
  if (!pathname) return undefined;
  if (ACCOUNT_PREFIXES.some((p) => under(pathname, p))) return 'account';
  // A tutor is opened from Explore (class page or the 1:1 tutors list).
  if (under(pathname, '/parent/tutors')) return 'explore';
  // Billing is the second half of the Classes tab (see TABS).
  if (under(pathname, '/parent/billing') || under(pathname, '/parent/transactions')) return 'classes';
  // Longest href first, so /parent/classes does not shadow a future
  // /parent/classes/[groupId] belonging to another tab.
  const match = [...TABS]
    .sort((a, b) => b.href.length - a.href.length)
    .find((t) => under(pathname, t.href));
  return match?.id;
}

export interface ParentV2ShellProps {
  children: ReactNode;
  /** Initials for the account chip. */
  initials?: string;
  nav?: boolean;
  header?: boolean;
  /** Content width from 768px up: 'wide' only for screens with a wide layout. */
  width?: 'reading' | 'wide';
  /** Header title once scrolled, from md up. Defaults to the current tab's name. */
  title?: string;
  /** Pinned under the content, e.g. a chat composer on a phone. */
  bottomBar?: ReactNode;
}

export default function ParentV2Shell({
  children,
  initials,
  nav = true,
  header = true,
  width = 'reading',
  title,
  bottomBar,
}: ParentV2ShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [needsPayment, setNeedsPayment] = useState(false);
  const [unread, setUnread] = useState(false);
  // The header chip had no handler at all, so it looked interactive and
  // did nothing. It now opens the account sheet, which is also where the
  // five sidebar sections the tab bar displaced now live.
  const [accountOpen, setAccountOpen] = useState(false);
  // Large screens: the bell opens a popup instead of the page.
  const [notifOpen, setNotifOpen] = useState(false);
  const closeNotif = useCallback(() => setNotifOpen(false), []);
  const { profile } = useProfile();
  const unreadMessages = useUnreadMessages(profile?.id, pathname);
  const profileName = profile?.display_name || profile?.full_name || undefined;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/parent/attention', { cache: 'no-store' });
        if (!res.ok) return;
        const json = await res.json();
        if (cancelled) return;
        const items: Array<{ kind: string }> = json.items ?? [];
        setNeedsPayment(items.some((i) => i.kind === 'payment'));
        setUnread(items.length > 0);
      } catch {
        // A chrome badge is not worth an error state. Leaving it off is the
        // honest failure: it under-reports rather than inventing a red dot.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  // The failed-payment dot moved with Billing onto the Classes tab; Messages
  // carries the unread-message dot the header inbox shows.
  const items: NavItem[] = TABS.map((t) =>
    t.id === 'classes'
      ? { ...t, badge: needsPayment }
      : t.id === 'messages'
        ? { ...t, badge: unreadMessages > 0 }
        : { ...t }
  );

  const active = activeFromPath(pathname);

  return (
    <>
    <NewUiShell
      active={active}
      title={title ?? TABS.find((t) => t.id === active)?.label}
      items={items}
      nav={nav}
      bottomBar={bottomBar}
      header={header}
      width={width}
      unread={unread}
      initials={initials}
      // The chip showed initials only, even with a photo on the account
      // (Liam, 6 Dec 2026).
      avatarUrl={profile?.avatar_url ?? null}
      // Inbox beside the bell, as on the student and tutor bars (owner,
      // 2026-11-30), with a dot while any message is unread.
      chatUnread={unreadMessages > 0}
      headerActions={['chat', 'bell']}
      headerExtra={<CreditsGiftButton href="/parent/rewards" enabled={Boolean(profile?.id)} />}
      onHeaderAction={(action) => {
        if (action === 'chat') {
          router.push('/parent/messages');
          return;
        }
        if (action !== 'bell') return;
        if (prefersNotificationsPopover() && pathname !== '/parent/notifications') setNotifOpen((o) => !o);
        else router.push('/parent/notifications');
      }}
      onAccount={() => setAccountOpen(true)}
      onSelect={(id) => {
        const tab = TABS.find((t) => t.id === id);
        if (tab) router.push(tab.href);
      }}
      logo={
        /* eslint-disable-next-line @next/next/no-img-element */
        // The mark alone, as on the student and tutor bars: the "itutor"
        // wordmark beside it was the parent bar's alone (owner, 13 Dec, X5).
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
        <img src="/brand/itutor-logo-on-dark.png" alt="iTutor" width={108} height={36} className="block h-9 w-auto" />
      }
      sideMark={
        /* The rail is 88px: the logo's mark only, cropped from the same image. */
        <span className="block h-9 w-[36px] overflow-hidden" aria-label="iTutor" role="img">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/itutor-logo-on-dark.png" alt="" width={108} height={36} className="block h-9 w-auto max-w-none" />
        </span>
      }
    >
      {children}
    </NewUiShell>

    <NotificationsPopover open={notifOpen} onClose={closeNotif}>
      {notifOpen ? <ParentNotificationsV2 variant="panel" /> : null}
    </NotificationsPopover>

    <ParentAccountSheet
      open={accountOpen}
      onClose={() => setAccountOpen(false)}
      name={profileName}
      onLogout={async () => {
        await supabase.auth.signOut();
        router.push('/login');
      }}
    />
    </>
  );
}
