'use client';

/**
 * The teacher's "Class" tile in the chat attach sheet (Figma TM04: "Lesson
 * shares one of your live classes as a card with its price and places"),
 * joined to Coupons & promotions (1 Dec 2026): under each class are its live
 * coupons, and a scholarship made for the person in this chat is offered first.
 *
 * Class-wide promotions need no picking: a plain class card already shows the
 * promoted price, because every card runs the checkout resolver when opened.
 *
 * Reads GET /api/tutor/coupons (the Coupons page's own data), so a coupon made
 * there is sendable here at once and vice versa.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { GraduationCap, Ticket, ChalkboardTeacher } from '@phosphor-icons/react';
import { Sheet } from '@/components/parent/v2/Sheet';
import { cn } from '@/lib/utils';
import { ttd } from '@/lib/promotions/pricing';

interface ClassOption {
  id: string;
  name: string;
  base_price: number;
  one_time: boolean;
}
interface Item {
  id: string;
  kind: string;
  group_id: string;
  class_name: string;
  code: string | null;
  new_price_ttd: number | null;
  discount: number;
  max_uses: number | null;
  use_count: number;
  active: boolean;
  live: boolean;
  redeemed_at: string | null;
  student: { id: string; name: string } | null;
}

export interface OfferChoice {
  groupId: string;
  className: string;
  coupon: string | null;
  kind: 'class' | 'coupon' | 'scholarship';
}

/** The sentence sent above the card. */
export function offerIntro(c: OfferChoice, firstName?: string): string {
  if (c.kind === 'scholarship') return `${firstName ? `${firstName}, I` : 'I'}’ve set up a scholarship for you in ${c.className}.`;
  if (c.kind === 'coupon') return `Here’s a coupon for ${c.className}.`;
  return `Have a look at ${c.className}.`;
}

function priceText(it: Item, cls?: ClassOption) {
  if (it.new_price_ttd === 0) return 'Free';
  if (it.new_price_ttd != null) return `${ttd(it.new_price_ttd)}${cls ? ` instead of ${ttd(cls.base_price)}` : ''}`;
  return `${it.discount}% off`;
}

const usable = (it: Item) =>
  it.active && it.live && !it.redeemed_at && !(it.kind === 'coupon' && it.max_uses && it.use_count >= it.max_uses);

export default function OfferPicker({
  open,
  onClose,
  onPick,
  forStudentId,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (c: OfferChoice) => void;
  /** The other person in the chat, when a student: their scholarships come first. */
  forStudentId?: string | null;
}) {
  const [classes, setClasses] = useState<ClassOption[] | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open || classes) return;
    fetch('/api/tutor/coupons', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => {
        setClasses(j.classes ?? []);
        setItems(j.items ?? []);
      })
      .catch(() => setFailed(true));
  }, [open, classes]);

  const scholarships = items.filter((it) => it.kind === 'scholarship' && usable(it) && it.student?.id === forStudentId);
  const couponsFor = (groupId: string) => items.filter((it) => it.kind === 'coupon' && it.code && it.group_id === groupId && usable(it));

  const row = (key: string, icon: React.ReactNode, title: string, sub: string, choice: OfferChoice, accent?: boolean) => (
    <li key={key}>
      <button
        type="button"
        onClick={() => onPick(choice)}
        className={cn(
          'flex w-full items-center gap-ds-3 rounded-ds-sm bw-hair border-border bg-surface-card px-ds-3 py-ds-2 text-left cursor-pointer',
          '[@media(hover:hover)_and_(pointer:fine)]:hover:border-ink'
        )}
      >
        <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-ds-sm', accent ? 'bg-accent-yellow' : 'bg-surface-sunken')}>{icon}</span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-body text-[15px] font-extrabold text-ink">{title}</span>
          <span className="truncate font-body text-[13px] text-ink-muted">{sub}</span>
        </span>
      </button>
    </li>
  );

  return (
    <Sheet open={open} onClose={onClose} title="Share a class">
      {failed ? (
        <p className="m-0 font-body text-[14px] text-ink-muted">Your classes didn’t load. Close this and try again.</p>
      ) : !classes ? (
        <div className="flex flex-col gap-ds-2" aria-busy>
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[56px] animate-pulse rounded-ds-sm bg-surface-sunken" />
          ))}
        </div>
      ) : classes.length === 0 ? (
        <p className="m-0 font-body text-[14px] text-ink-muted">You have no live classes to share yet.</p>
      ) : (
        <div className="flex flex-col gap-ds-4">
          {scholarships.length ? (
            <section className="flex flex-col gap-ds-2">
              <h3 className="m-0 font-body text-[12px] font-extrabold uppercase tracking-[0.08em] text-ink-muted">For this student</h3>
              <ul className="m-0 flex list-none flex-col gap-ds-2 p-0">
                {scholarships.map((it) =>
                  row(
                    it.id,
                    <GraduationCap size={18} weight="bold" aria-hidden />,
                    `Scholarship · ${it.class_name}`,
                    priceText(it, classes.find((c) => c.id === it.group_id)),
                    { groupId: it.group_id, className: it.class_name, coupon: null, kind: 'scholarship' },
                    true
                  )
                )}
              </ul>
            </section>
          ) : null}
          <section className="flex flex-col gap-ds-2">
            <h3 className="m-0 font-body text-[12px] font-extrabold uppercase tracking-[0.08em] text-ink-muted">Your classes</h3>
            <ul className="m-0 flex list-none flex-col gap-ds-2 p-0">
              {classes.flatMap((c) => [
                row(
                  c.id,
                  <ChalkboardTeacher size={18} weight="bold" aria-hidden />,
                  c.name,
                  c.base_price > 0 ? `${ttd(c.base_price)}${c.one_time ? '' : '/month'} · today’s price and offers` : 'Free',
                  { groupId: c.id, className: c.name, coupon: null, kind: 'class' }
                ),
                ...couponsFor(c.id).map((it) =>
                  row(
                    it.id,
                    <Ticket size={18} weight="bold" aria-hidden />,
                    `Coupon ${it.code} · ${c.name}`,
                    `${priceText(it, c)}${it.max_uses ? ` · ${it.max_uses - it.use_count} left` : ''}`,
                    { groupId: c.id, className: c.name, coupon: it.code, kind: 'coupon' },
                    true
                  )
                ),
              ])}
            </ul>
          </section>
          <p className="m-0 font-body text-[13px] text-ink-muted">
            The card always shows today’s price and places. Make a coupon or scholarship in{' '}
            <Link href="/tutor/coupons" className="font-extrabold text-ink underline">
              Coupons &amp; promotions
            </Link>
            .
          </p>
        </div>
      )}
    </Sheet>
  );
}
