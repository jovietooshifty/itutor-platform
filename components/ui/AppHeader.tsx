'use client';

/**
 * AppHeader — the top bar on every main page: logo left, icon buttons and the
 * account chip right.
 *
 * `tone="light"` (default) sits on `surface-page` with a hairline bottom
 * border, as in the Figma files; `tone="dark"` is for ink screens.
 *
 * THE CONSUMER SUPPLIES THE LOGO. The light-ground wordmark (green mark, ink
 * "itutor") exists in the parent Figma file but could not be exported into the
 * design system, so there is no asset to default to here. Passing nothing
 * renders no logo rather than a guessed one. (NewUiShell now supplies the
 * standard mark itself, so every role's header looks the same.)
 *
 * `logoHref` makes the logo a link: the shells point it at the signed-in
 * role's dashboard (owner, 13 Dec 2026). `hideSearch` drops the search button
 * from `actions` on a page that has its own search (student Explore).
 */

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { DsIcon } from './icons';

export type HeaderAction = 'bell' | 'chat' | 'search';

export interface AppHeaderProps {
  tone?: 'light' | 'dark';
  /** The logo element; supplied by the consumer. */
  logo?: ReactNode;
  /** Makes the logo a link here (the role's dashboard). */
  logoHref?: string;
  /** Drop 'search' from `actions` (a page with its own search box). */
  hideSearch?: boolean;
  /**
   * The page's name, shown from md up beside where the logo sits on a phone.
   * `titleVisible` fades it in once the page's own large title has scrolled
   * away, so the two are never on screen together.
   */
  title?: ReactNode;
  titleVisible?: boolean;
  actions?: HeaderAction[];
  /**
   * Something that sits before the icon buttons — the student credits pill
   * (Figma 2:1995, 2:2219, 2:2573). Supplied by the consumer, like the logo.
   */
  extra?: ReactNode;
  /** Red dot on the bell. */
  unread?: boolean;
  /** Red dot on the inbox (chat) button: unread messages. */
  chatUnread?: boolean;
  initials?: string;
  /**
   * The account's profile photo. Drawn in the chip in place of the initials;
   * the initials come back if the image fails to load.
   */
  avatarUrl?: string | null;
  onAction?: (action: HeaderAction) => void;
  onAccount?: () => void;
  className?: string;
}

const LABELS: Record<HeaderAction, string> = {
  bell: 'Notifications',
  chat: 'Messages',
  search: 'Search',
};

export function AppHeader({
  tone = 'light',
  logo,
  logoHref,
  hideSearch,
  title,
  titleVisible,
  actions: actionsProp = ['bell'],
  extra,
  unread,
  chatUnread,
  initials,
  avatarUrl,
  onAction,
  onAccount,
  className,
}: AppHeaderProps) {
  const dark = tone === 'dark';
  const actions = hideSearch ? actionsProp.filter((a) => a !== 'search') : actionsProp;
  // A broken or expired photo URL falls back to the initials instead of an
  // empty box with a broken-image glyph. Reset when the URL changes (a new
  // upload).
  const [photoFailed, setPhotoFailed] = useState(false);
  useEffect(() => setPhotoFailed(false), [avatarUrl]);
  const photo = avatarUrl && !photoFailed ? avatarUrl : null;

  return (
    <header
      className={cn(
        'flex h-14 items-center justify-between bw-b-hair pl-ds-4 pr-ds-card md:pl-ds-8 md:pr-ds-6',
        dark ? 'bg-ink border-ink' : 'bg-surface-page border-border',
        className
      )}
    >
      {logo && logoHref ? (
        // 44px tall touch target around a 26px mark; the -ml keeps the mark
        // where it sat before it became a link.
        <Link
          href={logoHref}
          aria-label="iTutor home"
          className="-ml-ds-2 inline-flex h-11 min-w-11 shrink-0 items-center justify-center rounded-ds-sm px-ds-2 no-underline"
        >
          {logo}
        </Link>
      ) : (
        logo ?? <span />
      )}
      {title ? (
        <span
          aria-hidden={!titleVisible}
          className={cn(
            'hidden min-w-0 truncate font-display text-[17px] font-extrabold leading-[22px] md:block',
            'transition-[opacity,transform] duration-200 ease-[cubic-bezier(.23,1,.32,1)]',
            titleVisible ? 'translate-y-0 opacity-100' : 'translate-y-[4px] opacity-0',
            dark ? 'text-on-ink' : 'text-ink'
          )}
        >
          {title}
        </span>
      ) : null}

      <div className="ml-auto flex items-center gap-ds-1h">
        {extra}
        {actions.map((action) => (
          <button
            key={action}
            type="button"
            aria-label={action === 'chat' && chatUnread ? 'Messages, unread' : LABELS[action]}
            onClick={onAction ? () => onAction(action) : undefined}
            className={cn(
              'relative inline-flex h-10 w-10 items-center justify-center',
              'rounded-ds-card border-0 bg-transparent cursor-pointer',
              dark ? 'text-on-ink' : 'text-ink'
            )}
          >
            <DsIcon name={action} size={22} />
            {(action === 'bell' && unread) || (action === 'chat' && chatUnread) ? (
              <i
                className={cn(
                  'absolute top-[6px] right-[7px] h-[10px] w-[10px]',
                  'rounded-ds-xs bg-danger bw-bold',
                  dark ? 'border-ink' : 'border-surface-page'
                )}
              />
            ) : null}
          </button>
        ))}

        <button
          type="button"
          aria-label="Account"
          onClick={onAccount}
          className={cn(
            'inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center overflow-hidden',
            'rounded-ds-sm border-0 p-0 font-extrabold text-[12px] text-brand cursor-pointer',
            dark ? 'bg-ink-raised' : 'bg-ink'
          )}
        >
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={photo}
              alt=""
              width={34}
              height={34}
              onError={() => setPhotoFailed(true)}
              className="block h-full w-full object-cover"
            />
          ) : (
            initials ?? ''
          )}
        </button>
      </div>
    </header>
  );
}

export default AppHeader;
