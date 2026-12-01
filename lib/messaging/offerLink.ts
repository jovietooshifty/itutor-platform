/**
 * Class and offer cards in chat (Figma iTutor Messages S18-1 and the shared
 * class card). A card is NOT a new message type: it is an ordinary text
 * message carrying the class's own link, the same link the Coupons page shares
 * (/student/explore/<groupId>?coupon=CODE). So nothing changes in send_message
 * or the messages table, an old app shows a working link, and the card reads
 * the live class every time it is opened (cards never lock a price).
 */

export interface OfferLink {
  groupId: string;
  coupon: string | null;
  /** The message text with the link taken out (may be empty). */
  text: string;
}

const LINK_RE =
  /https?:\/\/[^\s/]+\/(?:student\/explore|parent\/classes|classes)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\?coupon=([A-Za-z0-9-]{4,24}))?[^\s]*/i;

export function parseOfferLink(content: string | null | undefined): OfferLink | null {
  if (!content) return null;
  const m = content.match(LINK_RE);
  if (!m) return null;
  return {
    groupId: m[1].toLowerCase(),
    coupon: m[2] ? m[2].toUpperCase() : null,
    text: content.replace(m[0], '').replace(/\s{2,}/g, ' ').trim(),
  };
}

/** The link a card message carries. The sender's own origin, like couponUrl. */
export function offerLinkFor(groupId: string, coupon?: string | null): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://myitutor.com';
  return `${origin}/student/explore/${groupId}${coupon ? `?coupon=${encodeURIComponent(coupon)}` : ''}`;
}

/** Where the card's button goes for the person reading it. */
export function offerHref(role: string | null | undefined, groupId: string, coupon: string | null): string {
  const q = coupon ? `?coupon=${encodeURIComponent(coupon)}` : '';
  if (role === 'parent') return `/parent/classes/${groupId}${q}`;
  if (role === 'tutor') return `/tutor/classes/${groupId}`;
  return `/student/explore/${groupId}${q}`;
}

/** Inbox preview for a card message. */
export function offerPreview(content: string | null | undefined): string | null {
  const o = parseOfferLink(content);
  if (o) return o.text || (o.coupon ? 'Shared an offer' : 'Shared a class');
  // The stored inbox preview is cut short, which can leave half a class link.
  if (!content) return null;
  const partial = content.match(/\s*https?:\/\/\S*\/(?:student\/explore|parent\/classes|classes)\/\S*$/i);
  if (!partial) return null;
  return content.slice(0, partial.index).trim() || 'Shared a class';
}
