'use client';

/**
 * A class or offer posted in a chat (Figma iTutor Messages S18-1 "Lesson
 * invite", P09-2 shared class card with "TT$20 OFF THIS CLASS").
 *
 * Reads the live class every time (GET /api/messages/offer-card): a card never
 * locks a price, so a coupon that has run out or a class that has filled says
 * so here instead of promising what checkout will not honour.
 *
 * Claim (2 Dec 2026): a student claims the offer right here. The button calls
 * the same subscribe route as the class page, with the card's coupon, so the
 * price, the parent's approval gate and the free-scholarship path are the
 * class page's own. Free = they are in; paid = straight to checkout; a child
 * whose parent pays = the request goes to the parent. One-time classes and
 * anything unexpected fall back to the class page.
 *
 * A clash with something already on the student's schedule (13 Dec) is a
 * heads-up shown above Claim (ScheduleConflictNotice, Trinidad time); Claim
 * stays enabled, as the server no longer refuses on a clash.
 */

import { useEffect, useState } from 'react';
import { CheckCircle, HourglassMedium } from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui';
import ScheduleConflictNotice from '@/components/booking/ScheduleConflictNotice';
import { durationPhrase, ttd } from '@/lib/promotions/pricing';
import { offerHref } from '@/lib/messaging/offerLink';

interface Card {
  id: string;
  name: string;
  subject: string | null;
  tutor: { name: string; avatar: string | null } | null;
  available: boolean;
  places_left: number | null;
  base_price: number;
  one_time: boolean;
  best: {
    kind: string;
    price: number;
    discount_percent: number;
    duration_months: number | null;
    expires_at: string | null;
  } | null;
  coupon: { code: string; status: string; message: string | null } | null;
  membership?: 'member' | 'pending' | null;
  /** When the student's membership began (offer-card API). */
  member_since?: string | null;
  viewer_is_student?: boolean;
}

type Claim =
  | { state: 'idle' }
  | { state: 'busy' }
  | { state: 'joined' }
  | { state: 'parent'; note: string }
  | { state: 'error'; note: string };

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

export default function OfferCard({
  groupId,
  coupon,
  viewerRole,
  forStudent,
  mine,
  sentAt,
}: {
  groupId: string;
  coupon: string | null;
  /** The reader's role: decides where the button goes and what it says. */
  viewerRole?: string | null;
  /** The tutor's view of a card in a student's chat: price for that student. */
  forStudent?: string | null;
  mine?: boolean;
  /** When the card's message was sent: tells "claimed it" from "was already in". */
  sentAt?: string | null;
}) {
  const [card, setCard] = useState<Card | null>(null);
  const [failed, setFailed] = useState(false);
  const [claim, setClaim] = useState<Claim>({ state: 'idle' });
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    const q = new URLSearchParams({ group: groupId });
    if (coupon) q.set('coupon', coupon);
    if (forStudent) q.set('student', forStudent);
    fetch(`/api/messages/offer-card?${q}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: Card) => !cancelled && setCard(j))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [groupId, coupon, forStudent]);

  const shell = cn(
    'w-[300px] max-w-full overflow-hidden rounded-ds-card bw-bold border-ink bg-surface-card text-left shadow-edge-ink',
    mine ? 'self-end' : 'self-start'
  );

  if (failed) {
    return (
      <div className={cn(shell, 'p-ds-3 font-body text-[13px] text-ink-muted')}>This class is no longer available.</div>
    );
  }
  if (!card) {
    return <div className={cn(shell, 'h-[180px] animate-pulse bg-surface-sunken')} aria-busy />;
  }

  const offer = card.best;
  const couponBad = card.coupon && card.coupon.status !== 'applied';
  const saving = offer && offer.price < card.base_price ? card.base_price - offer.price : 0;
  const free = !(card.base_price > 0);
  const price = offer ? offer.price : card.base_price;
  const per = card.one_time ? '' : '/month';
  const full = card.places_left === 0;
  const scholarship = offer?.kind === 'scholarship';
  const member = card.membership === 'member' || claim.state === 'joined';
  // Liam, 6 Dec 2026: an offer sent to a student who was ALREADY in the class
  // read "Claimed" on both sides. It is claimed only when the membership
  // began after the message was sent (or the student just claimed it here).
  const sentMs = sentAt ? Date.parse(sentAt) : NaN;
  const sinceMs = card.member_since ? Date.parse(card.member_since) : NaN;
  const claimedHere =
    claim.state === 'joined' ||
    (card.membership === 'member' && Number.isFinite(sentMs) && Number.isFinite(sinceMs) && sinceMs >= sentMs);
  const alreadyIn = member && !claimedHere;
  const tag = !card.available
    ? 'CLASS CLOSED'
    : claimedHere && (scholarship || card.coupon)
      ? 'CLAIMED'
    : alreadyIn
      ? 'ALREADY ENROLLED'
    : scholarship
      ? 'SCHOLARSHIP'
      : card.coupon && !couponBad
        ? 'COUPON'
        : saving > 0
          ? 'OFFER'
          : 'SHARED CLASS';
  const href = offerHref(viewerRole, card.id, card.coupon && !couponBad ? card.coupon.code : null);
  // A student who is in the class goes to their own class page, not back to
  // the marketplace listing with a coupon they cannot use (Liam, 6 Dec 2026).
  const memberHref = viewerRole === 'parent' || viewerRole === 'tutor' ? href : `/student/classes/${card.id}`;
  const usableCoupon = card.coupon && !couponBad ? card.coupon.code : null;
  const canClaim =
    Boolean(card.viewer_is_student) && card.available && !full && !card.one_time && !card.membership && claim.state !== 'joined';

  const doClaim = async () => {
    setClaim({ state: 'busy' });
    const res = await fetch(`/api/groups/${card.id}/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(usableCoupon ? { couponCode: usableCoupon } : {}),
    }).catch(() => null);
    const j: any = res ? await res.json().catch(() => ({})) : {};
    if (res && res.ok && j.parent_approval_required) {
      setClaim({
        state: 'parent',
        note: j.already_pending ? 'Already sent to your parent to approve.' : 'Sent to your parent to approve. The price is saved with it.',
      });
    } else if (res && res.ok && j.free) {
      setClaim({ state: 'joined' });
    } else if (res && res.ok && typeof j.checkout_url === 'string' && j.checkout_url.startsWith('/')) {
      window.location.assign(j.checkout_url);
    } else {
      setClaim({ state: 'error', note: j.error ?? 'That did not work. Open the class to finish.' });
    }
  };

  const cta =
    viewerRole === 'tutor'
      ? 'View class'
      : !card.available || full
        ? 'View class'
        : viewerRole === 'parent'
          ? 'Book for my child'
          : canClaim && price === 0
            ? 'Claim free place'
            : canClaim && saving > 0
              ? `Claim ${ttd(price)}${per}`
              : saving > 0
                ? 'Use offer'
                : 'Join class';

  return (
    <div className={shell}>
      {saving > 0 && card.available ? (
        <div className="bg-accent-yellow px-ds-3 py-[6px] font-body text-[12px] font-extrabold uppercase tracking-[0.06em] text-ink">
          {ttd(saving)} off this class{offer?.duration_months ? ` · ${durationPhrase(offer.duration_months)}` : ''}
        </div>
      ) : null}
      <div className="flex flex-col gap-ds-2 p-ds-3">
        <span
          className={cn(
            'self-start rounded-[4px] px-[7px] py-[2px] font-body text-[11px] font-extrabold tracking-[0.06em]',
            tag === 'CLASS CLOSED' ? 'bg-surface-sunken text-ink-muted' : 'bg-ink text-brand'
          )}
        >
          {tag}
        </span>
        <div className="flex items-center gap-ds-2">
          <span className="flex h-[44px] w-[44px] shrink-0 items-center justify-center overflow-hidden rounded-ds-full bg-ink font-body text-[13px] font-extrabold text-white">
            {card.tutor?.avatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={card.tutor.avatar} alt="" className="h-full w-full object-cover" />
            ) : (
              initials(card.tutor?.name ?? card.name)
            )}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="line-clamp-2 font-display text-[17px] font-extrabold leading-[1.2] text-ink">{card.name}</span>
            <span className="truncate font-body text-[13px] text-ink-muted">
              {[card.subject, card.tutor?.name].filter(Boolean).join(' · ')}
            </span>
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-ds-2">
          <span className="flex items-baseline gap-ds-2">
            <span className="font-display text-[22px] font-extrabold tabular-nums text-ink">
              {free || price === 0 ? 'Free' : ttd(price)}
              {!free && price > 0 ? <small className="ml-[2px] font-body text-[13px] font-normal text-ink-muted">{per}</small> : null}
            </span>
            {saving > 0 ? (
              <s className="font-body text-[14px] tabular-nums text-ink-muted">{ttd(card.base_price)}</s>
            ) : null}
          </span>
          {card.places_left != null ? (
            <span className="font-body text-[13px] font-extrabold text-ink">
              {full ? 'Full' : `${card.places_left} place${card.places_left === 1 ? '' : 's'} left`}
            </span>
          ) : null}
        </div>
        {couponBad ? (
          <p className="m-0 rounded-ds-sm bg-surface-sunken px-ds-2 py-[6px] font-body text-[12px] text-ink">
            {card.coupon!.message ?? 'This coupon can’t be used any more.'} The class is shown at today’s price.
          </p>
        ) : offer?.expires_at && saving > 0 ? (
          <p className="m-0 font-body text-[12px] text-ink-muted">
            Offer ends{' '}
            {new Date(offer.expires_at).toLocaleDateString('en-TT', { day: 'numeric', month: 'short' })}
          </p>
        ) : null}
        {member && viewerRole !== 'tutor' ? (
          <div className="ds-rise flex flex-col gap-ds-2">
            <p className="m-0 flex items-center gap-ds-2 font-body text-[14px] font-extrabold text-ink">
              <CheckCircle size={20} weight="fill" className="shrink-0 text-brand" aria-hidden />
              {claimedHere ? 'Claimed. You’re in the class.' : 'You’re already in this class.'}
            </p>
            <Button variant="outline" size="sm" className="self-start" onClick={() => router.push(memberHref)}>
              Open class
            </Button>
          </div>
        ) : member && viewerRole === 'tutor' && forStudent ? (
          <p className="m-0 flex items-center gap-ds-2 font-body text-[13px] font-extrabold text-ink">
            <CheckCircle size={18} weight="fill" className="shrink-0 text-brand" aria-hidden />
            {claimedHere ? 'Claimed. They’re in the class.' : 'Already in this class when this was sent.'}
          </p>
        ) : card.membership === 'pending' && viewerRole !== 'tutor' ? (
          <div className="flex flex-col gap-ds-2">
            <p className="m-0 flex items-center gap-ds-2 font-body text-[13px] text-ink">
              <HourglassMedium size={18} weight="bold" className="shrink-0" aria-hidden />
              Your place is waiting on a payment or approval.
            </p>
            <Button variant="outline" size="sm" className="self-start" onClick={() => router.push(href)}>
              Open class
            </Button>
          </div>
        ) : claim.state === 'parent' ? (
          <p className="ds-rise m-0 flex items-center gap-ds-2 font-body text-[14px] font-extrabold text-ink">
            <HourglassMedium size={18} weight="bold" className="shrink-0" aria-hidden />
            {claim.note}
          </p>
        ) : canClaim ? (
          <>
            {/* A heads-up, never a stop: Claim below stays enabled. */}
            <ScheduleConflictNotice groupId={card.id} />
            {claim.state === 'error' ? (
              <p role="alert" className="m-0 font-body text-[13px] font-extrabold text-danger">
                {claim.note}{' '}
                <Link href={href} className="ds-link text-ink underline">
                  Open class
                </Link>
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => void doClaim()}
              disabled={claim.state === 'busy'}
              className="ds-press mt-[2px] flex h-12 w-full select-none items-center justify-center rounded-ds-sm bw-bold border-ink bg-brand font-body text-[16px] font-extrabold text-ink shadow-edge-ink [touch-action:manipulation] cursor-pointer disabled:opacity-70"
            >
              {claim.state === 'busy' ? 'Claiming…' : cta}
            </button>
          </>
        ) : (
          <Link
            href={href}
            className="ds-press mt-[2px] flex h-11 items-center justify-center rounded-ds-sm bw-bold border-ink bg-brand font-body text-[15px] font-extrabold text-ink no-underline shadow-edge-ink"
          >
            {cta}
          </Link>
        )}
      </div>
    </div>
  );
}
