'use client';

/**
 * "My best matches" empty state — the redesigned card shown when no class
 * matches the student's saved search (match_class === 'none').
 *
 * Two-column layout: content on the left, yellow illustration panel on the
 * right. Collapses to a single column on narrow viewports (≤560px) with the
 * illustration on top.
 *
 * ALERT TOGGLE: The platform has no cancel-alert endpoint, so the subscribed
 * state is a one-way confirmation (no aria-pressed, no "Turn off" link). If a
 * cancel route is added later, wire `aria-pressed` and the "Turn off" link back
 * in and add a handler for it.
 *
 * TEXT SWAP: When the button is pressed and the request succeeds, the headline
 * and body fade out (140ms) while the new copy loads, then fade back in. The
 * container height does not change — both strings fit in one or two lines at
 * this width, so no layout jump occurs.
 *
 * EXISTING API: the form POSTs to /api/finder/notify-me which responds with a
 * 303 redirect to /find/results?notify=ok (success) or ?notify=failed (error).
 * We POST via fetch, follow the redirect, and check the final URL.
 */

import { useState, useRef, useCallback } from 'react';
import Link from 'next/link';
import { Bell, Check, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { signupThenNotify, type FinderRole } from '@/lib/finder/links';

const FOCUS =
  'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-brand-edge';

interface Props {
  lessonType: string | null;
  requestId: string;
  browseHref: string;
  isAnonymous: boolean;
  /** The role chosen at /start, so signup does not ask for it again. */
  role: FinderRole;
  /** True when the server confirmed the student already has an active alert. */
  initialSubscribed?: boolean;
  /** ?notify= URL param from the previous no-JS form POST. */
  notify?: string;
}

export default function ZeroStateCard({
  lessonType,
  requestId,
  browseHref,
  isAnonymous,
  role,
  initialSubscribed = false,
  notify,
}: Props) {
  const isOneOnOne = lessonType === 'one_on_one';

  const headlineDefault = isOneOnOne
    ? 'One-to-one matching is not open yet.'
    : 'No class in this subject yet.';
  const bodyDefault = isOneOnOne
    ? "We have recorded what you are looking for. The Finder matches group classes for now. Browse those, or we’ll let you know when one-to-one opens."
    : "The moment a teacher opens a class that fits, we’ll let you know.";
  const headlineSubscribed = "You’re on the list";
  const bodySubscribed = "We’ll let you know the moment a class matches your search.";

  const [subscribed, setSubscribed] = useState(initialSubscribed || notify === 'ok');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(notify === 'failed');
  const [fading, setFading] = useState(false);
  const liveRef = useRef<HTMLSpanElement>(null);

  const handleSubscribe = useCallback(async () => {
    if (pending || subscribed || fading) return;
    setPending(true);
    setError(false);
    try {
      const form = new FormData();
      form.append('request_id', requestId);
      const res = await fetch('/api/finder/notify-me', { method: 'POST', body: form });
      if (res.ok && res.url.includes('notify=ok')) {
        // Fade out → swap text → fade in
        setFading(true);
        await new Promise<void>((r) => setTimeout(r, 160));
        setSubscribed(true);
        setPending(false);
        await new Promise<void>((r) => setTimeout(r, 20));
        setFading(false);
        if (liveRef.current) liveRef.current.textContent = "You’ll be notified when a class opens.";
      } else {
        setError(true);
        setPending(false);
        if (liveRef.current) liveRef.current.textContent = "Couldn’t save that. Try again.";
      }
    } catch {
      setError(true);
      setPending(false);
      if (liveRef.current) liveRef.current.textContent = "Couldn’t save that. Try again.";
    }
  }, [pending, subscribed, fading, requestId]);

  return (
    /* Stage: centers the card in the remaining page area below the chips */
    <div className="mt-ds-3 flex min-h-[calc(100dvh-260px)] items-center justify-center pb-4 pt-ds-2 max-[560px]:min-h-0 max-[560px]:pb-2">
      <section
        aria-labelledby="zs-title"
        className={cn(
          'grid w-full max-w-[660px] gap-6 p-[10px]',
          'bw-bold border-ink bg-surface-card',
          'rounded-[22px] shadow-[0_6px_0_rgb(var(--ds-ink))]',
          '[grid-template-columns:minmax(0,1fr)_200px]',
          'max-[560px]:[grid-template-columns:1fr]',
          // No entrance animation when the subscribed state is known at load time
          initialSubscribed
            ? ''
            : 'animate-[zs-entrance_300ms_cubic-bezier(0.23,1,0.32,1)_both]',
          'motion-reduce:animate-none',
        )}
      >
        {/* Content column */}
        <div className="flex flex-col px-[22px] pb-[20px] pt-[24px] max-[560px]:px-[14px] max-[560px]:pb-[16px] max-[560px]:pt-[10px]">

          {/* Headline + body — fades during the subscribed-state transition */}
          <div
            className={cn(
              'transition-[opacity,filter] duration-[140ms] ease-out',
              'motion-reduce:transition-none',
              fading ? 'opacity-0 blur-[2px]' : 'opacity-100',
            )}
          >
            <h2
              id="zs-title"
              className="m-0 font-display text-[27px] font-extrabold leading-[1.15] tracking-[-0.2px] text-ink"
            >
              {subscribed ? headlineSubscribed : headlineDefault}
            </h2>
            <p className="mt-[10px] text-[16px] leading-[1.55] text-ink-muted">
              {subscribed ? bodySubscribed : bodyDefault}
            </p>
          </div>

          {/* Alert CTA */}
          {isAnonymous ? (
            /* Anonymous: sign-up gate */
            <Link
              href={signupThenNotify(role)}
              className={cn(
                'mt-6 inline-flex self-start items-center gap-[10px]',
                'rounded-[14px] bw-bold border-ink',
                'bg-brand px-[22px] py-[15px]',
                'font-body text-[16px] font-bold leading-none text-ink',
                'shadow-[0_4px_0_rgb(var(--ds-ink))]',
                FOCUS,
              )}
            >
              <Bell className="size-[18px] shrink-0" strokeWidth={2} aria-hidden />
              <span>Tell me when a class opens</span>
            </Link>
          ) : (
            /* Authenticated: live alert toggle (one-way, no cancel endpoint) */
            <button
              type="button"
              onClick={subscribed ? undefined : handleSubscribe}
              aria-busy={pending || undefined}
              className={cn(
                'mt-6 inline-flex self-start items-center gap-[10px]',
                'rounded-[14px] bw-bold border-ink',
                'px-[22px] py-[15px]',
                'font-body text-[16px] font-bold leading-none',
                'transition-[transform,box-shadow,background-color] duration-[100ms] ease-out',
                'motion-reduce:active:translate-y-0',
                FOCUS,
                subscribed
                  ? 'cursor-default bg-ink text-on-ink shadow-[0_4px_0_#0f6e3f]'
                  : [
                      'active:translate-y-[3px] active:shadow-[0_1px_0_rgb(var(--ds-ink))]',
                      'bg-brand text-ink shadow-[0_4px_0_rgb(var(--ds-ink))]',
                      'hover:bg-[#45dd85]',
                    ],
              )}
            >
              {subscribed ? (
                <>
                  <Check className="size-[18px] shrink-0" strokeWidth={3} aria-hidden />
                  <span>On the list</span>
                </>
              ) : (
                <>
                  <Bell className="size-[18px] shrink-0" strokeWidth={2} aria-hidden />
                  <span>Tell me when a class opens</span>
                </>
              )}
            </button>
          )}

          {error && (
            <p role="alert" className="mt-2 text-[14px] text-danger">
              Couldn&rsquo;t save that. Try again.
            </p>
          )}

          {/* Links row */}
          <div className="mt-[18px] flex min-h-[26px] flex-wrap items-center gap-x-5 gap-y-2">
            <Link
              href={browseHref}
              className={cn(
                'inline-flex items-center gap-[6px] py-[2px]',
                'text-[15px] font-bold text-ink',
                'underline [text-decoration-thickness:2px] underline-offset-[4px]',
                '[&_svg]:transition-transform [&_svg]:duration-200 [&_svg]:ease-out',
                'hover:[&_svg]:translate-x-[3px]',
                FOCUS,
              )}
            >
              Browse everything available now
              <ArrowRight className="size-[16px]" strokeWidth={2.5} aria-hidden />
            </Link>
          </div>

          {/* Screen-reader live region for state changes */}
          <span ref={liveRef} className="sr-only" aria-live="polite" aria-atomic="true" />
        </div>

        {/* Illustration column — decorative, aria-hidden */}
        <div
          aria-hidden="true"
          className="relative min-h-[220px] overflow-hidden rounded-[14px] bg-accent-yellow max-[560px]:order-first max-[560px]:min-h-[180px]"
        >
          {/* Back ghost card */}
          <div
            className="bw-bold bw-dashed absolute h-[134px] w-[108px] rounded-[12px] border-ink/70 bg-white/35"
            style={{ left: 24, top: 40, transform: 'rotate(-7deg)' }}
          />
          {/* Front ghost card */}
          <div
            className="bw-bold absolute h-[134px] w-[108px] rounded-[12px] border-ink bg-surface-card p-2 shadow-[0_3px_0_rgb(var(--ds-ink))]"
            style={{ left: 60, top: 52, transform: 'rotate(5deg)' }}
          >
            <div className="h-[54px] rounded-[7px] bg-surface-sunken" />
            <div className="mt-[11px] h-[9px] w-4/5 rounded bg-[#c9d2c8]" />
            <div className="mt-2 h-[9px] w-[55%] rounded bg-[#c9d2c8]" />
          </div>
          {/* Bell badge */}
          <div className="absolute right-5 top-6 flex size-12 items-center justify-center rounded-full bg-ink text-on-ink">
            <Bell className="size-[22px]" strokeWidth={2} />
            {subscribed && (
              <span
                className={cn(
                  'absolute -right-[3px] -top-[3px]',
                  'flex size-5 items-center justify-center rounded-full',
                  'border-[2px] border-accent-yellow bg-brand text-ink',
                  'animate-[zs-pop_220ms_cubic-bezier(0.23,1,0.32,1)_both]',
                  'motion-reduce:animate-none',
                )}
              >
                <Check className="size-[12px]" strokeWidth={3} />
              </span>
            )}
          </div>
        </div>
      </section>

      <style>{`
        @keyframes zs-entrance {
          from { opacity: 0; transform: translateY(8px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        @keyframes zs-pop {
          from { opacity: 0; transform: scale(.85); }
          to   { opacity: 1; transform: scale(1); }
        }
      `}</style>
    </div>
  );
}
