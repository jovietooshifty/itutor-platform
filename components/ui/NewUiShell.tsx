'use client';

/**
 * NewUiShell — the layout shell for the new, light-only UI.
 *
 * THIS IS NOT DashboardLayout AND MUST NOT BECOME IT. The existing shell is
 * dark (`itutor-card` #0F0F0F and friends) and the design system has no dark
 * theme — neither Figma file defines one. Rather than teach the old shell a
 * second theme, the new UI gets its own, and the two live side by side until
 * NEXT_PUBLIC_NEW_UI_ENABLED flips.
 *
 * `.ds-root` is what makes the design-system tokens resolve: it retargets the
 * four CSS variables whose Tailwind names collide with legacy ones
 * (brand, ink, ink-muted, border) plus the two font variables. See
 * ds-tokens.css for why that indirection exists.
 *
 * WIDER SCREENS. The frames are drawn at 390px and the system has no tablet or
 * desktop frame, so below 768px this is exactly the phone column the frames
 * show. From md up the tab bar becomes SideNav (a rail on tablets, a sidebar
 * from lg), and every page sits in ONE page frame, 1280px at most and centred,
 * so a title starts at the same x on every tab and does not jump sideways as
 * the parent switches between them. `width` only decides what fills it:
 * - 'wide': the screen lays itself out across the whole frame (columns, a
 *   grid, list and detail side by side).
 * - 'reading' (default): a single column capped at 720px, held to the frame's
 *   LEFT edge rather than centred, for detail pages and forms. Cards and rows
 *   were drawn for a phone; past ~720px they become stripes.
 * The header becomes a see-through layer from md up, and takes the page's
 * name once the page's own title has scrolled under it.
 * The wide-screen layout is PROVISIONAL: no frame exists to check it against.
 *
 * HEADER LOGO (13 Dec 2026). Every role shows the same iTutor mark in the
 * phone header (the parent header used to add an "itutor" wordmark the
 * student and tutor headers did not), and it links to the role's dashboard:
 * `homeHref`, else worked out from the path (/student/... -> the student
 * dashboard, and so on). A consumer's `logo` is only used with `customLogo`.
 *
 * BOTTOM SPACE. The tab bar pads itself by the bottom safe area, and the page
 * content ends with room for the phone's floating browser bar, so the last
 * card on a page is never left underneath either. env(safe-area-inset-*) is 0
 * unless the viewport meta has viewport-fit=cover (app/layout.tsx).
 */

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { roleHomeFromPath } from '@/lib/ui/roleHome';
import './ds-tokens.css';
import { SystemBarBackdrop } from './SystemBars';
import { AppHeader, type AppHeaderProps, type HeaderAction } from './AppHeader';
import { BottomNav, DEFAULT_NAV, type NavItem } from './BottomNav';
import { SideNav } from './SideNav';
import WelcomeTour from '@/components/welcome/WelcomeTour';

export interface NewUiShellProps {
  children: ReactNode;
  /** id of the current tab. */
  active?: string;
  items?: NavItem[];
  /** Hide the tab bar on flows and detail pages, as the Figma files specify. */
  nav?: boolean;
  onSelect?: (id: string) => void;
  headerTone?: AppHeaderProps['tone'];
  headerActions?: HeaderAction[];
  /** Bell / chat / search. Without it the header buttons do nothing. */
  onHeaderAction?: AppHeaderProps['onAction'];
  /** The account chip. Without it the avatar does nothing. */
  onAccount?: AppHeaderProps['onAccount'];
  /**
   * Ignored in the phone header unless `customLogo` is set: every role shows
   * the standard mark (13 Dec 2026). Kept for compatibility.
   */
  logo?: ReactNode;
  /** Use `logo` instead of the standard mark in the phone header. */
  customLogo?: boolean;
  /**
   * Where the header logo goes. Defaults to the dashboard of the role area in
   * the current path (/student, /tutor, /parent), else '/'.
   */
  homeHref?: string;
  /**
   * Hide the header's search button. Undefined = hidden automatically while
   * the Explore tab is active (that page has its own search, and the button
   * only led back to it); pass false to keep it there.
   */
  hideHeaderSearch?: boolean;
  /** Passed to AppHeader's `extra` slot, before the icon buttons. */
  headerExtra?: ReactNode;
  unread?: boolean;
  /** Red dot on the inbox button (unread messages). */
  chatUnread?: boolean;
  initials?: string;
  /** Profile photo for the account chip; initials are the fallback. */
  avatarUrl?: string | null;
  /** Drop the header too, for full-bleed flows. */
  header?: boolean;
  /** Content column width from md up. See the note above. */
  width?: 'reading' | 'wide';
  /** The page's name for the header, from md up, once scrolled. */
  title?: ReactNode;
  /**
   * A bar pinned to the bottom of the screen, directly above the phone tab bar
   * (the student class page's price + Join bar, Figma 2:922). It shares the
   * tab bar's sticky container so the two can never overlap. The consumer
   * decides when it shows (e.g. `lg:hidden` when a side panel takes over).
   */
  bottomBar?: ReactNode;
  /** Light-on-ink logo and small mark for the side navigation. */
  sideLogo?: ReactNode;
  sideMark?: ReactNode;
  /** Foot of the lg sidebar (tutor "me" card). */
  sideFooter?: ReactNode;
  className?: string;
}

export function NewUiShell({
  children,
  active,
  items = DEFAULT_NAV,
  nav = true,
  onSelect,
  headerTone = 'light',
  headerActions = ['bell'],
  onHeaderAction,
  onAccount,
  logo,
  customLogo,
  homeHref,
  hideHeaderSearch,
  headerExtra,
  unread,
  chatUnread,
  initials,
  avatarUrl,
  header = true,
  width = 'reading',
  title,
  sideLogo,
  sideMark,
  sideFooter,
  bottomBar,
  className,
}: NewUiShellProps) {
  // The side navigation shows on every screen from md up, detail pages
  // included: the phone hides the tab bar there to save height, which a
  // sidebar does not cost. `nav` therefore only governs the phone tab bar.
  const side = items.length > 0;

  const pathname = usePathname();
  const home = homeHref ?? roleHomeFromPath(pathname) ?? '/';
  const headerLogo = customLogo && logo ? logo : STANDARD_MARK;
  const hideSearch = hideHeaderSearch ?? active === 'explore';

  // The large page title is ~48px tall at the top of the content; once the
  // page has scrolled past it, the header carries the name instead.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    if (!title) return;
    const onScroll = () => setScrolled(window.scrollY > 56);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [title]);

  return (
    <div className="ds-root min-h-screen min-h-dvh bg-surface-page md:flex">
      <WelcomeTour />
      {nav || bottomBar ? null : <SystemBarBackdrop className="bg-surface-page" edge="bottom" />}
      {side ? (
        <SideNav
          items={items}
          active={active}
          onSelect={onSelect}
          logo={sideLogo}
          mark={sideMark}
          footer={sideFooter}
          className="sticky top-0 z-20 hidden h-screen shrink-0 md:flex"
        />
      ) : null}
      <div className="mx-auto flex min-h-screen w-full min-w-0 max-w-[430px] flex-col bg-surface-page md:mx-0 md:max-w-none md:flex-1">
        {header ? (
          <AppHeader
            tone={headerTone}
            actions={headerActions}
            onAction={onHeaderAction}
            onAccount={onAccount}
            logo={side ? <span className="flex md:hidden">{headerLogo}</span> : headerLogo}
            logoHref={home}
            hideSearch={hideSearch}
            title={title}
            titleVisible={scrolled}
            extra={headerExtra}
            unread={unread}
            chatUnread={chatUnread}
            initials={initials}
            avatarUrl={avatarUrl}
            // The top safe area (notch / status bar) is added ABOVE the 56px
            // bar rather than taken out of it. 0 without viewport-fit=cover.
            className="ds-glass sticky top-0 z-10 h-[calc(56px+env(safe-area-inset-top,0px))] pt-[env(safe-area-inset-top,0px)]"
          />
        ) : null}

        {/* Phone bottom padding. Without a tab bar: 24px plus the safe area,
            so the last card clears the floating browser bar (Stream, Rewards:
            13 Dec). With one, the bar is in the flow below the content and
            pads itself for the safe area. */}
        <main
          className={cn(
            'flex-1 px-ds-4 pt-ds-4 md:px-ds-8 md:py-ds-5',
            header ? null : 'pt-[calc(16px+env(safe-area-inset-top,0px))]',
            nav || bottomBar ? 'pb-ds-5' : 'pb-[calc(24px+env(safe-area-inset-bottom,0px))]',
            className
          )}
        >
          <div className="mx-auto w-full md:max-w-[1280px]">
            {width === 'wide' ? children : <div className="w-full md:max-w-[720px]">{children}</div>}
          </div>
        </main>

        {nav || bottomBar ? (
          <div className="kbd-lift sticky bottom-0 z-10">
            {bottomBar}
            {nav ? (
              <BottomNav items={items} active={active} onSelect={onSelect} className="kbd-hide md:hidden" />
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** The one header logo every role shows: the green mark, 30x26. */
const STANDARD_MARK = (
  // eslint-disable-next-line @next/next/no-img-element
  <img src="/brand/itutor-mark.svg" alt="iTutor" width={30} height={26} className="block h-[26px] w-[30px]" />
);

export default NewUiShell;
