'use client';

/**
 * Coupons & scholarships for the student in an open chat (teacher side,
 * 2 Dec 2026). Lives in the right-hand pane of the tutor's Messages from
 * 1280px, and in a sheet from the thread header below that.
 *
 *   Scholarship  one student, one class: free or a lower price. Created with
 *                POST /api/tutor/coupons (the Coupons page's own route, same
 *                rules), which emails + notifies the student and their
 *                parents with a link back to THIS chat. Then the card is sent.
 *   Coupon       send a live class coupon, or make one and send it. The
 *                student is emailed + notified (POST /api/messages/offer-notify).
 *
 * The student claims from the card in the chat (components/messaging/OfferCard).
 * Everything here reads and writes through the same API as Coupons &
 * promotions, so the two never disagree.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { CheckCircle, GraduationCap, Plus, Ticket } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { MIN_PAID_PRICE_TTD, ttd } from '@/lib/promotions/pricing';
import type { OfferChoice } from '@/components/messaging/OfferPicker';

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
  price_duration_months: number | null;
  expires_at: string | null;
  max_uses: number | null;
  use_count: number;
  active: boolean;
  live: boolean;
  redeemed_at: string | null;
  student: { id: string; name: string } | null;
}
interface StudentRow {
  id: string;
  name: string;
  classes: Array<{ id: string; name: string }>;
  paying: string[];
}

type Tab = 'scholarship' | 'coupon';
type Covers = 'all' | '1' | '3';

const COVERS_LABEL: Record<Covers, string> = { all: 'Every payment', '1': 'First payment', '3': 'First 3 payments' };
const coversToMonths = (c: Covers): number | null => (c === 'all' ? null : Number(c));

const usableCoupon = (it: Item) =>
  it.kind === 'coupon' && it.active && it.live && !(it.max_uses && it.use_count >= it.max_uses);

/* ─── small pieces (DS: hairline cards, ink edges, 16px inputs) ─── */

function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="m-0 font-body text-[12px] font-extrabold uppercase tracking-[0.04em] text-ink-muted">{children}</p>;
}

function Chip({ on, children, onClick, disabled }: { on: boolean; children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'ds-press h-9 select-none rounded-ds-full px-ds-3 font-body text-[14px] font-extrabold [touch-action:manipulation] cursor-pointer disabled:cursor-default disabled:opacity-40',
        on ? 'bw-bold border-ink bg-ink text-white' : 'bw-hair border-border bg-surface-card text-ink'
      )}
    >
      {children}
    </button>
  );
}

function PrimaryButton({ children, busy, disabled, onClick }: { children: ReactNode; busy?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      className="ds-press flex h-12 w-full select-none items-center justify-center rounded-ds-sm bw-bold border-ink bg-brand font-body text-[16px] font-extrabold text-ink shadow-edge-ink [touch-action:manipulation] cursor-pointer disabled:cursor-default disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function PriceInput({ value, onChange, id, suffix }: { value: string; onChange: (v: string) => void; id: string; suffix?: string }) {
  return (
    <div className="flex h-12 items-center gap-ds-2 rounded-ds-sm bw-hair border-ink bg-surface-card px-ds-3 focus-within:ring-2 focus-within:ring-ink/25">
      <label htmlFor={id} className="font-body text-[15px] font-extrabold text-ink-muted">
        TT$
      </label>
      <input
        id={id}
        inputMode="decimal"
        enterKeyHint="done"
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ''))}
        className="min-w-0 flex-1 border-0 bg-transparent p-0 font-body text-[16px] font-extrabold tabular-nums text-ink outline-none"
        placeholder="0"
      />
      {suffix ? <span className="shrink-0 font-body text-[13px] text-ink-muted">{suffix}</span> : null}
    </div>
  );
}

function ClassRows({
  classes,
  value,
  onChange,
  blocked,
}: {
  classes: ClassOption[];
  value: string | null;
  onChange: (id: string) => void;
  /** Class id → why it can't be chosen. */
  blocked?: Record<string, string>;
}) {
  return (
    <div role="radiogroup" className="flex flex-col overflow-hidden rounded-ds-card bw-hair border-border bg-surface-card">
      {classes.map((c, i) => {
        const why = blocked?.[c.id];
        const on = value === c.id;
        return (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={Boolean(why)}
            onClick={() => onChange(c.id)}
            className={cn(
              'ds-press flex min-h-[52px] w-full select-none items-center gap-ds-3 border-0 bg-transparent px-ds-3 py-ds-2 text-left [touch-action:manipulation] cursor-pointer disabled:cursor-default',
              i > 0 && 'bw-t-hair border-line-soft',
              on && 'bg-[#eef8f1]'
            )}
          >
            <span
              aria-hidden
              className={cn(
                'flex h-5 w-5 shrink-0 items-center justify-center rounded-ds-full',
                on ? 'bw-bold border-ink bg-ink' : 'bw-hair border-border-strong bg-surface-card'
              )}
            >
              {on ? <span className="h-2 w-2 rounded-ds-full bg-brand" /> : null}
            </span>
            <span className={cn('flex min-w-0 flex-1 flex-col', why && 'opacity-50')}>
              <span className="truncate font-body text-[15px] font-extrabold text-ink">{c.name}</span>
              <span className="font-body text-[13px] text-ink-muted">
                {why ?? `${ttd(c.base_price)}${c.one_time ? ' once' : ' a month'}`}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* ─── the panel ─────────────────────────────────────────── */

export default function ChatRewardsPanel({
  studentId,
  studentName,
  conversationId,
  onSend,
  disabled,
}: {
  studentId: string;
  studentName: string;
  conversationId: string;
  /** Posts the card in this chat. Resolves true when it sent. */
  onSend: (c: OfferChoice) => Promise<boolean>;
  /** Blocked chat, or a pending request: nothing can be sent. */
  disabled?: boolean;
}) {
  const first = studentName.split(' ')[0] || studentName;
  const [classes, setClasses] = useState<ClassOption[] | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [student, setStudent] = useState<StudentRow | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [tab, setTab] = useState<Tab>('scholarship');

  // scholarship form
  const [sClass, setSClass] = useState<string | null>(null);
  const [sFree, setSFree] = useState(true);
  const [sPrice, setSPrice] = useState('');
  const [sCovers, setSCovers] = useState<Covers>('all');

  // coupon form
  const [making, setMaking] = useState(false);
  const [cClass, setCClass] = useState<string | null>(null);
  const [cPrice, setCPrice] = useState('');

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const doneTimer = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const [a, b] = await Promise.all([
        fetch('/api/tutor/coupons', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject())),
        fetch('/api/tutor/coupons/students', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { students: [] })),
      ]);
      setClasses((a.classes ?? []) as ClassOption[]);
      setItems((a.items ?? []) as Item[]);
      setStudent(((b.students ?? []) as StudentRow[]).find((s) => s.id === studentId) ?? null);
    } catch {
      setLoadError(true);
    }
  }, [studentId]);

  useEffect(() => {
    setClasses(null);
    setDone(null);
    setError(null);
    setSClass(null);
    setCClass(null);
    setMaking(false);
    void load();
  }, [load]);

  useEffect(() => () => {
    if (doneTimer.current) window.clearTimeout(doneTimer.current);
  }, []);

  const flash = (msg: string) => {
    setDone(msg);
    if (doneTimer.current) window.clearTimeout(doneTimer.current);
    doneTimer.current = window.setTimeout(() => setDone(null), 6000);
  };

  const given = useMemo(
    () => items.filter((it) => it.kind === 'scholarship' && it.student?.id === studentId && (it.active || it.redeemed_at)),
    [items, studentId]
  );
  const coupons = useMemo(() => items.filter(usableCoupon), [items]);
  const classById = useMemo(() => new Map((classes ?? []).map((c) => [c.id, c])), [classes]);

  // A scholarship is for a student in one of your classes, and applies when
  // they join: a class they already pay for can't take one.
  const knowsStudent = Boolean(student && student.classes.length > 0);
  const blocked = useMemo(() => {
    const out: Record<string, string> = {};
    for (const id of student?.paying ?? []) out[id] = `${first} already pays for this class`;
    return out;
  }, [student, first]);

  const sCls = sClass ? classById.get(sClass) : undefined;
  const cCls = cClass ? classById.get(cClass) : undefined;

  function checkPrice(raw: string, base: number, allowFree: boolean): number | string {
    const n = Math.round(Number(raw) * 100) / 100;
    if (raw.trim() === '' || !Number.isFinite(n)) return 'Enter the new price.';
    if (n >= base) return `The new price must be lower than ${ttd(base)}.`;
    if (n === 0 && allowFree) return 0;
    if (n < MIN_PAID_PRICE_TTD) return `The price must be at least ${ttd(MIN_PAID_PRICE_TTD)}${allowFree ? ', or free' : ''}.`;
    return n;
  }

  const giveScholarship = async () => {
    if (!sCls) return;
    setError(null);
    const price = sFree ? 0 : checkPrice(sPrice, sCls.base_price, true);
    if (typeof price === 'string') return setError(price);
    setBusy('scholarship');
    try {
      const res = await fetch('/api/tutor/coupons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'scholarship',
          groupId: sCls.id,
          studentId,
          newPrice: price,
          durationMonths: price === 0 || sCls.one_time ? null : coversToMonths(sCovers),
          conversationId,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? 'Could not give the scholarship.');
      const sent = await onSend({ kind: 'scholarship', groupId: sCls.id, className: sCls.name, coupon: null });
      flash(
        sent
          ? `Scholarship sent. ${first} has an email and can claim it from the card.`
          : `Scholarship saved and ${first} was emailed, but the card didn’t post. Try Send again.`
      );
      setSClass(null);
      setSPrice('');
      void load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not give the scholarship.');
    } finally {
      setBusy(null);
    }
  };

  const sendCoupon = async (groupId: string, className: string, code: string) => {
    setError(null);
    setBusy(code);
    try {
      const sent = await onSend({ kind: 'coupon', groupId, className, coupon: code });
      if (!sent) throw new Error('The card didn’t send. Try again.');
      const res = await fetch('/api/messages/offer-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, groupId, coupon: code }),
      }).catch(() => null);
      const j = res ? await res.json().catch(() => ({})) : {};
      flash(
        j.notified
          ? `Coupon sent. ${first} has an email and can claim it from the card.`
          : j.duplicate
            ? `Coupon sent again. ${first} was already emailed about it today.`
            : `Coupon sent in the chat.`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The card didn’t send.');
    } finally {
      setBusy(null);
    }
  };

  const makeCoupon = async () => {
    if (!cCls) return;
    setError(null);
    const price = checkPrice(cPrice, cCls.base_price, false);
    if (typeof price === 'string') return setError(price);
    setBusy('new-coupon');
    try {
      const res = await fetch('/api/tutor/coupons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'coupon', groupId: cCls.id, newPrice: price, durationMonths: null }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.code) throw new Error(j.error ?? 'Could not make the coupon.');
      setMaking(false);
      setCPrice('');
      setCClass(null);
      void load();
      setBusy(null);
      await sendCoupon(cCls.id, cCls.name, j.code);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not make the coupon.');
      setBusy(null);
    }
  };

  /* ─── render ─── */

  if (loadError) {
    return (
      <section className="flex flex-col gap-ds-2">
        <Eyebrow>Coupons &amp; scholarships</Eyebrow>
        <p className="m-0 font-body text-[13px] text-ink-muted">This didn’t load.</p>
        <button type="button" onClick={() => void load()} className="ds-link self-start border-0 bg-transparent p-0 font-body text-[14px] font-extrabold text-ink underline cursor-pointer">
          Try again
        </button>
      </section>
    );
  }
  if (!classes) {
    return (
      <section className="flex flex-col gap-ds-2" aria-busy>
        <Eyebrow>Coupons &amp; scholarships</Eyebrow>
        <div className="h-10 animate-pulse rounded-ds-full bg-surface-sunken" />
        <div className="h-[120px] animate-pulse rounded-ds-card bg-surface-sunken" />
      </section>
    );
  }
  if (classes.length === 0) {
    return (
      <section className="flex flex-col gap-ds-2">
        <Eyebrow>Coupons &amp; scholarships</Eyebrow>
        <p className="m-0 font-body text-[13px] text-ink-muted">
          You need a paid class to give a coupon or scholarship.
        </p>
      </section>
    );
  }

  const tabIndex = tab === 'scholarship' ? 0 : 1;

  return (
    <section aria-label={`Coupons and scholarships for ${studentName}`} className="flex flex-col gap-ds-3">
      <div className="flex items-baseline justify-between gap-ds-2">
        <Eyebrow>Coupons &amp; scholarships</Eyebrow>
        <Link href="/tutor/coupons" className="ds-link font-body text-[12px] font-extrabold text-ink-muted">
          Manage
        </Link>
      </div>

      {/* Segmented control, thumb slides (ds-seg-thumb). */}
      <div role="tablist" aria-label="Kind" className="relative grid grid-cols-2 rounded-ds-full bg-surface-sunken p-[3px]">
        <span
          aria-hidden
          className="ds-seg-thumb absolute bottom-[3px] left-[3px] top-[3px] w-[calc(50%-3px)] rounded-ds-full bw-hair border-ink bg-surface-card"
          style={{ transform: `translateX(${tabIndex * 100}%)` }}
        />
        {(
          [
            ['scholarship', 'Scholarship', <GraduationCap key="g" size={16} weight="bold" aria-hidden />],
            ['coupon', 'Coupon', <Ticket key="t" size={16} weight="bold" aria-hidden />],
          ] as const
        ).map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              setTab(id);
              setError(null);
            }}
            className={cn(
              'relative z-[1] flex h-9 select-none items-center justify-center gap-[6px] border-0 bg-transparent font-body text-[14px] font-extrabold [touch-action:manipulation] cursor-pointer',
              tab === id ? 'text-ink' : 'text-ink-muted'
            )}
          >
            {icon}
            {label}
          </button>
        ))}
      </div>

      {done ? (
        <p role="status" className="ds-rise m-0 flex items-start gap-ds-2 rounded-ds-sm bg-[#eef8f1] px-ds-3 py-ds-2 font-body text-[13px] font-extrabold leading-[18px] text-ink">
          <CheckCircle size={18} weight="fill" className="mt-[1px] shrink-0 text-brand" aria-hidden />
          {done}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="m-0 font-body text-[13px] font-extrabold text-danger">
          {error}
        </p>
      ) : null}

      {tab === 'scholarship' ? (
        <div key="s" className="ds-rise flex flex-col gap-ds-3">
          {given.length > 0 ? (
            <div className="flex flex-col gap-ds-2">
              <Eyebrow>Given to {first}</Eyebrow>
              <ul className="m-0 flex list-none flex-col gap-ds-2 p-0">
                {given.map((it) => {
                  const claimed = Boolean(it.redeemed_at);
                  return (
                    <li key={it.id} className="flex items-center gap-ds-2 rounded-ds-sm bw-hair border-border bg-surface-card px-ds-3 py-ds-2">
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-body text-[14px] font-extrabold text-ink">{it.class_name}</span>
                        <span className="font-body text-[12px] text-ink-muted">
                          {it.new_price_ttd === 0 ? 'Free' : it.new_price_ttd != null ? ttd(it.new_price_ttd) : `${it.discount}% off`}
                          {' · '}
                          {claimed ? 'Claimed' : it.live ? 'Waiting to claim' : 'Ended'}
                        </span>
                      </span>
                      {!claimed && it.live ? (
                        <button
                          type="button"
                          disabled={disabled || busy !== null}
                          onClick={async () => {
                            setBusy(it.id);
                            const ok = await onSend({ kind: 'scholarship', groupId: it.group_id, className: it.class_name, coupon: null });
                            setBusy(null);
                            if (ok) flash('Sent again in the chat.');
                          }}
                          className="ds-press h-8 shrink-0 select-none rounded-ds-full bw-hair border-ink bg-surface-card px-ds-3 font-body text-[13px] font-extrabold text-ink [touch-action:manipulation] cursor-pointer disabled:opacity-50"
                        >
                          {busy === it.id ? '…' : 'Send again'}
                        </button>
                      ) : claimed ? (
                        <CheckCircle size={20} weight="fill" className="shrink-0 text-brand" aria-label="Claimed" />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {!knowsStudent ? (
            <div className="flex flex-col gap-ds-2 rounded-ds-sm bg-surface-sunken p-ds-3">
              <p className="m-0 font-body text-[13px] leading-[18px] text-ink">
                Scholarships are for students in one of your classes. {first} isn’t in one yet, so send a coupon instead.
              </p>
              <button type="button" onClick={() => setTab('coupon')} className="ds-link self-start border-0 bg-transparent p-0 font-body text-[14px] font-extrabold text-ink underline cursor-pointer">
                Send a coupon
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-ds-2">
                <Eyebrow>Class</Eyebrow>
                <ClassRows classes={classes} value={sClass} onChange={setSClass} blocked={blocked} />
              </div>
              {sCls ? (
                <div className="ds-rise flex flex-col gap-ds-3">
                  <div className="flex flex-col gap-ds-2">
                    <Eyebrow>Price for {first}</Eyebrow>
                    <div className="flex flex-wrap gap-ds-2">
                      <Chip on={sFree} onClick={() => setSFree(true)}>
                        Free
                      </Chip>
                      <Chip on={!sFree} onClick={() => setSFree(false)}>
                        Lower price
                      </Chip>
                    </div>
                    {!sFree ? (
                      <PriceInput
                        id="chat-scholarship-price"
                        value={sPrice}
                        onChange={setSPrice}
                        suffix={`${sCls.one_time ? '' : '/month · '}usually ${ttd(sCls.base_price)}`}
                      />
                    ) : null}
                  </div>
                  {!sFree && !sCls.one_time ? (
                    <div className="flex flex-col gap-ds-2">
                      <Eyebrow>Covers</Eyebrow>
                      <div className="flex flex-wrap gap-ds-2">
                        {(['all', '1', '3'] as Covers[]).map((c) => (
                          <Chip key={c} on={sCovers === c} onClick={() => setSCovers(c)}>
                            {COVERS_LABEL[c]}
                          </Chip>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  <PrimaryButton busy={busy === 'scholarship'} disabled={disabled || busy !== null} onClick={() => void giveScholarship()}>
                    {busy === 'scholarship' ? 'Giving…' : `Give ${first} a scholarship`}
                  </PrimaryButton>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : (
        <div key="c" className="ds-rise flex flex-col gap-ds-3">
          {coupons.length > 0 ? (
            <ul className="m-0 flex list-none flex-col gap-ds-2 p-0">
              {coupons.map((it) => {
                const cls = classById.get(it.group_id);
                return (
                  <li key={it.id} className="flex items-center gap-ds-2 rounded-ds-sm bw-hair border-border bg-surface-card px-ds-3 py-ds-2">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-body text-[14px] font-extrabold text-ink">{it.class_name}</span>
                      <span className="truncate font-body text-[12px] text-ink-muted">
                        {it.new_price_ttd != null ? ttd(it.new_price_ttd) : `${it.discount}% off`}
                        {cls ? ` instead of ${ttd(cls.base_price)}` : ''}
                        {it.code ? ` · ${it.code}` : ''}
                        {it.max_uses ? ` · ${it.max_uses - it.use_count} left` : ''}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={disabled || busy !== null || !it.code}
                      onClick={() => void sendCoupon(it.group_id, it.class_name, it.code!)}
                      className="ds-press h-8 shrink-0 select-none rounded-ds-full bw-bold border-ink bg-brand px-ds-3 font-body text-[13px] font-extrabold text-ink [touch-action:manipulation] cursor-pointer disabled:opacity-50"
                    >
                      {busy === it.code ? 'Sending…' : 'Send'}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : !making ? (
            <p className="m-0 font-body text-[13px] text-ink-muted">You have no live coupons yet.</p>
          ) : null}

          {making ? (
            <div className="ds-rise flex flex-col gap-ds-3 rounded-ds-card bw-hair border-border bg-surface-page p-ds-3">
              <Eyebrow>New coupon</Eyebrow>
              <ClassRows classes={classes} value={cClass} onChange={setCClass} />
              {cCls ? (
                <PriceInput
                  id="chat-coupon-price"
                  value={cPrice}
                  onChange={setCPrice}
                  suffix={`${cCls.one_time ? '' : '/month · '}usually ${ttd(cCls.base_price)}`}
                />
              ) : null}
              <PrimaryButton busy={busy === 'new-coupon'} disabled={disabled || !cCls || busy !== null} onClick={() => void makeCoupon()}>
                {busy === 'new-coupon' ? 'Making…' : `Make and send to ${first}`}
              </PrimaryButton>
              <button
                type="button"
                onClick={() => setMaking(false)}
                className="ds-link self-center border-0 bg-transparent p-0 font-body text-[14px] font-extrabold text-ink-muted cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={disabled}
              onClick={() => setMaking(true)}
              className="ds-press flex h-11 select-none items-center justify-center gap-ds-2 rounded-ds-sm bw-hair border-ink bg-surface-card font-body text-[15px] font-extrabold text-ink [touch-action:manipulation] cursor-pointer disabled:opacity-50"
            >
              <Plus size={16} weight="bold" aria-hidden />
              New coupon
            </button>
          )}
        </div>
      )}

      <p className="m-0 font-body text-[12px] leading-[17px] text-ink-muted">
        {first} gets an email and a notice, and claims it from the card in this chat.
      </p>
    </section>
  );
}
