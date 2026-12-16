'use client';

/**
 * Coupons & promotions, new UI — /tutor/coupons.
 *
 * Three things a teacher can make, all stored in group_promotions and all
 * applied by the same checkout resolver (lib/promotions/resolve):
 *   Coupon       a code for one class, shared as a link. The teacher types the
 *                new price; the percentage is worked out for them.
 *   Scholarship  one student's own price, down to free. Only they see it.
 *   Promotion    a percentage off for everyone until a date.
 * Before creating, the teacher sees what they will earn at the new price after
 * iTutor's commission — their real rate, from GET /api/tutor/coupons.
 *
 * PROVISIONAL layout (no canvas frame), built from the same pieces as the
 * other tutor V2 screens.
 *
 * MESSAGES (1 Dec 2026). Coupons and Messages overlap, so they share one
 * path: "Send in Messages" on a coupon, scholarship or promotion opens (or
 * starts) the chat with a student and posts the live class card with the
 * offer (components/messaging/OfferCard), the same card the chat's "Class"
 * tile sends. A scholarship goes straight to its student.
 */

import DateInput from '@/components/ui/DateInput';
import NumberInput from '@/components/ui/NumberInput';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ChatCircle, Check, Copy, GraduationCap, Megaphone, ShareNetwork, Ticket } from '@phosphor-icons/react';
import { getOrCreateConversation, sendMessage } from '@/lib/services/notificationService';
import { offerLinkFor } from '@/lib/messaging/offerLink';
import { offerIntro } from '@/components/messaging/OfferPicker';
import { Button, Card, Tag } from '@/components/ui';
import { Sheet } from '@/components/parent/v2/Sheet';
import { useProfile } from '@/lib/hooks/useProfile';
import { cn } from '@/lib/utils';
import {
  MIN_PAID_PRICE_TTD,
  discountPercentFor,
  durationPhrase,
  payoutAt,
  round2,
  ttd,
} from '@/lib/promotions/pricing';
import TutorV2Shell from './TutorV2Shell';

type Kind = 'coupon' | 'scholarship' | 'promotion';

interface ClassOption {
  id: string;
  name: string;
  subject: string | null;
  pricing_model: string | null;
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
  duration_days: number | null;
  student_cap: number | null;
  max_uses: number | null;
  use_count: number;
  active: boolean;
  live: boolean;
  redeemed_at: string | null;
  created_at: string;
  student: { id: string; name: string } | null;
}

interface Student {
  id: string;
  name: string;
  classes: Array<{ id: string; name: string }>;
  paying: string[];
}

interface Data {
  classes: ClassOption[];
  commission_rate: number;
  items: Item[];
  schema_missing?: boolean;
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-TT', { day: 'numeric', month: 'long', year: 'numeric' });

/** End of the chosen day, local time, so "until 15 January" includes the 15th. */
const endOfDayIso = (date: string) => new Date(`${date}T23:59:59`).toISOString();

const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function couponUrl(groupId: string, code: string) {
  // The page's own origin: a staging coupon must open on staging, where it exists.
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://myitutor.com';
  return `${origin}/student/explore/${groupId}?coupon=${encodeURIComponent(code)}`;
}

/* ─── Share a coupon link ─────────────────────────────── */

function ShareLinkButtons({ url, title }: { url: string; title: string }) {
  const [copied, setCopied] = useState(false);
  // The phone's share sheet on touch devices, copy on desktop and as fallback.
  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    setCanShare(
      typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        window.matchMedia?.('(pointer: coarse)').matches === true
    );
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this link', url);
    }
  };

  const share = async () => {
    try {
      await navigator.share({ title, text: title, url });
    } catch (e: any) {
      // Cancelling the sheet is not an error; anything else falls back to copy.
      if (e?.name !== 'AbortError') await copy();
    }
  };

  return (
    <div className="flex flex-wrap gap-ds-2">
      {canShare ? (
        <button
          type="button"
          onClick={() => void share()}
          className="ds-press inline-flex min-h-[44px] items-center gap-ds-2 rounded-ds-btn bw-hair border-ink bg-surface-card px-ds-3 text-[14px] font-extrabold text-ink"
        >
          <ShareNetwork size={18} weight="bold" aria-hidden /> Share link
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => void copy()}
        className="ds-press inline-flex min-h-[44px] items-center gap-ds-2 rounded-ds-btn bw-hair border-ink bg-surface-card px-ds-3 text-[14px] font-extrabold text-ink"
      >
        {copied ? <Check size={18} weight="bold" aria-hidden /> : <Copy size={18} weight="bold" aria-hidden />}
        {copied ? 'Copied' : 'Copy link'}
      </button>
    </div>
  );
}

/* ─── Small form pieces ───────────────────────────────── */

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-ds-1">
      <span className="text-[14px] font-extrabold text-ink">{label}</span>
      {children}
      {hint ? <span className="text-[13px] leading-[18px] text-ink-muted">{hint}</span> : null}
    </label>
  );
}

const inputCls =
  'h-[48px] w-full rounded-ds-btn bw-hair border-border-strong bg-surface-card px-ds-3 text-[16px] text-ink focus:outline-none focus:border-brand-edge';

function Choice({
  selected,
  disabled,
  onSelect,
  title,
  children,
}: {
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div
      role="radio"
      aria-checked={selected}
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      onClick={() => !disabled && onSelect()}
      onKeyDown={(e) => {
        if (!disabled && (e.key === ' ' || e.key === 'Enter')) {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        'flex w-full items-center gap-ds-3 rounded-ds-card bg-surface-card p-ds-3 text-left',
        selected ? 'bw-bold border-ink' : 'bw-hair border-border',
        disabled ? 'opacity-45' : 'cursor-pointer'
      )}
    >
      <span
        aria-hidden
        className={cn(
          'flex size-5 flex-none items-center justify-center rounded-ds-full',
          selected ? 'bw-bold border-ink' : 'bw-hair border-border'
        )}
      >
        {selected ? <span className="size-[10px] rounded-ds-full bg-ink" /> : null}
      </span>
      <span className="min-w-0 flex-1 text-[15px] font-extrabold text-ink">{title}</span>
      {children}
    </div>
  );
}

/* ─── The create sheet ────────────────────────────────── */

type DurationMode = 'first' | 'months' | 'every';

function CreateSheet({
  kind,
  data,
  onClose,
  onCreated,
}: {
  kind: Kind;
  data: Data;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [groupId, setGroupId] = useState<string>(data.classes[0]?.id ?? '');
  const cls = data.classes.find((c) => c.id === groupId) ?? null;
  const base = cls?.base_price ?? 0;
  const monthly = Boolean(cls && !cls.one_time);

  const [priceText, setPriceText] = useState('');
  const [pctText, setPctText] = useState('');
  const [mode, setMode] = useState<DurationMode>(kind === 'coupon' ? 'first' : 'every');
  const [monthsText, setMonthsText] = useState('3');
  const [expiry, setExpiry] = useState('');
  const [maxUsesText, setMaxUsesText] = useState('');
  const [studentId, setStudentId] = useState<string | null>(null);
  const [students, setStudents] = useState<Student[] | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ code: string; groupId: string; className: string } | null>(null);

  useEffect(() => {
    if (kind !== 'scholarship') return;
    fetch('/api/tutor/coupons/students', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { students: [] }))
      .then((j) => setStudents(j.students ?? []))
      .catch(() => setStudents([]));
  }, [kind]);

  // ── the price being set ──
  const newPrice: number | null = useMemo(() => {
    if (kind === 'promotion') {
      const pct = Number(pctText);
      if (!pctText.trim() || !Number.isFinite(pct)) return null;
      return round2(base * (1 - pct / 100));
    }
    const n = Number(priceText);
    if (!priceText.trim() || !Number.isFinite(n)) return null;
    return round2(n);
  }, [kind, pctText, priceText, base]);

  const pctOff = newPrice !== null && base > 0 ? discountPercentFor(base, newPrice) : null;
  const free = kind === 'scholarship' && newPrice === 0;
  const effectiveMode: DurationMode = free ? 'every' : mode;

  const problem: string | null = (() => {
    if (!cls) return 'Choose a class.';
    if (kind === 'scholarship' && !studentId) return 'Choose a student.';
    if (kind === 'promotion') {
      const pct = Number(pctText);
      if (!pctText.trim()) return 'Enter the discount.';
      if (!Number.isInteger(pct) || pct < 1 || pct > 90) return 'Choose a discount between 1% and 90%.';
      if (newPrice !== null && newPrice < MIN_PAID_PRICE_TTD) return `The price after the discount must be at least ${ttd(MIN_PAID_PRICE_TTD)}.`;
      if (!expiry) return 'Choose when the promotion ends.';
    } else {
      if (newPrice === null) return 'Enter the new price.';
      if (newPrice < 0) return 'The price cannot be negative.';
      if (newPrice >= base) return `The new price must be lower than ${ttd(base)}.`;
      if (newPrice === 0 && kind === 'coupon') return 'A coupon cannot make the class free. Use a scholarship for one student.';
      if (newPrice > 0 && newPrice < MIN_PAID_PRICE_TTD) {
        return `The new price must be at least ${ttd(MIN_PAID_PRICE_TTD)}${kind === 'scholarship' ? ', or 0 for free' : ''}.`;
      }
    }
    if (monthly && effectiveMode === 'months') {
      const n = Number(monthsText);
      if (!Number.isInteger(n) || n < 2 || n > 24) return 'Choose between 2 and 24 months.';
    }
    if (kind === 'coupon' && maxUsesText.trim()) {
      const n = Number(maxUsesText);
      if (!Number.isInteger(n) || n < 1) return 'Max uses must be a whole number.';
    }
    return null;
  })();

  const durationMonths: number | null = !monthly
    ? null
    : effectiveMode === 'every'
      ? null
      : effectiveMode === 'first'
        ? 1
        : Number(monthsText);

  const submit = async () => {
    if (problem || !cls) return;
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { type: kind, groupId: cls.id, durationMonths };
      if (kind === 'promotion') body.discountPercent = Number(pctText);
      else body.newPrice = newPrice;
      if (kind === 'scholarship') body.studentId = studentId;
      if (expiry && kind !== 'scholarship') body.expiresAt = endOfDayIso(expiry);
      if (kind === 'coupon' && maxUsesText.trim()) body.maxUses = Number(maxUsesText);
      const res = await fetch('/api/tutor/coupons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save it. Please try again.');
      onCreated();
      if (kind === 'coupon' && json.code) setCreated({ code: json.code, groupId: cls.id, className: cls.name });
      else onClose();
    } catch (e: any) {
      setError(e?.message ?? 'Could not save it.');
    } finally {
      setBusy(false);
    }
  };

  const title = created
    ? 'Your coupon is ready'
    : kind === 'coupon'
      ? 'Create a coupon'
      : kind === 'scholarship'
        ? 'Give a scholarship'
        : 'Run a promotion';

  const shownStudents = (students ?? []).filter((s) => !q.trim() || s.name.toLowerCase().includes(q.trim().toLowerCase()));
  const rate = data.commission_rate;
  const atNew = newPrice !== null && newPrice >= 0 ? payoutAt(newPrice, rate) : null;
  const atBase = payoutAt(base, rate);

  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      footer={
        created ? (
          <Button block size="lg" onClick={onClose}>
            Done
          </Button>
        ) : (
          <Button block size="lg" disabled={busy || Boolean(problem)} onClick={() => void submit()}>
            {busy
              ? 'Saving…'
              : kind === 'coupon'
                ? 'Create coupon'
                : kind === 'scholarship'
                  ? 'Give scholarship'
                  : 'Start promotion'}
          </Button>
        )
      }
    >
      {created ? (
        <div className="flex flex-col gap-ds-3">
          <p className="m-0 text-[15px] text-ink">
            Share this link. Opening it takes a family to <strong>{created.className}</strong> with the coupon already
            applied at checkout.
          </p>
          <div className="break-all rounded-ds-card bw-hair border-border bg-surface-sunken p-ds-3 text-[14px] font-bold text-ink">
            {couponUrl(created.groupId, created.code)}
          </div>
          <p className="m-0 text-[13px] text-ink-muted">Code: {created.code}</p>
          <ShareLinkButtons url={couponUrl(created.groupId, created.code)} title={`A coupon for ${created.className} on iTutor`} />
        </div>
      ) : (
        <div className="flex flex-col gap-ds-4">
          <Field label="Class">
            <select className={inputCls} value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              {data.classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {ttd(c.base_price)}
                  {c.one_time ? ' course' : '/month'}
                </option>
              ))}
            </select>
          </Field>

          {kind === 'scholarship' ? (
            <section className="flex flex-col gap-ds-2">
              <span className="text-[14px] font-extrabold text-ink">Student</span>
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search your students"
                aria-label="Search your students"
                className={inputCls}
              />
              {students === null ? (
                <div className="h-14 animate-pulse rounded-ds-card bg-surface-sunken" aria-busy />
              ) : shownStudents.length === 0 ? (
                <p className="m-0 text-[13px] text-ink-muted">
                  {students.length === 0
                    ? 'Scholarships are for students in (or asking to join) one of your classes. Nobody is yet.'
                    : 'No student matches that.'}
                </p>
              ) : (
                <div role="radiogroup" aria-label="Student" className="flex max-h-[260px] flex-col gap-ds-2 overflow-y-auto">
                  {shownStudents.map((s) => {
                    const paysHere = Boolean(cls && s.paying.includes(cls.id));
                    return (
                      <Choice
                        key={s.id}
                        selected={studentId === s.id}
                        disabled={paysHere}
                        onSelect={() => setStudentId(s.id)}
                        title={s.name}
                      >
                        <span className="text-right text-[12px] leading-[16px] text-ink-muted">
                          {paysHere ? 'Already pays for this class' : s.classes.map((c) => c.name).join(', ')}
                        </span>
                      </Choice>
                    );
                  })}
                </div>
              )}
              <p className="m-0 text-[13px] leading-[18px] text-ink-muted">
                A scholarship applies when the student joins. It cannot change a subscription that is already running.
              </p>
            </section>
          ) : null}

          {kind === 'promotion' ? (
            <Field
              label="Discount for everyone"
              hint={cls ? `This class is currently ${ttd(base)}${monthly ? ' a month' : ''}.` : undefined}
            >
              <span className="flex items-center gap-1 rounded-ds-btn bw-hair border-border-strong bg-surface-card px-ds-3 focus-within:border-brand-edge">
                <NumberInput
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={90}
                  value={pctText}
                  onChange={(e) => setPctText(e.target.value)}
                  aria-label="Discount percentage"
                  className="h-[46px] w-full border-0 bg-transparent p-0 text-[16px] font-extrabold tabular-nums text-ink focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <span className="text-[15px] font-bold text-ink-muted">% off</span>
              </span>
            </Field>
          ) : (
            <Field
              label="New price"
              hint={
                cls
                  ? `This class is currently ${ttd(base)}${monthly ? ' a month' : ''}. What will the new price be?${
                      kind === 'scholarship' ? ' Enter 0 to make it free.' : ''
                    }`
                  : undefined
              }
            >
              <span className="flex items-center gap-1 rounded-ds-btn bw-hair border-border-strong bg-surface-card px-ds-3 focus-within:border-brand-edge">
                <span className="text-[15px] font-bold text-ink-muted">TT$</span>
                <NumberInput
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={priceText}
                  onChange={(e) => setPriceText(e.target.value)}
                  aria-label="New price in TT dollars"
                  className="h-[46px] w-full border-0 bg-transparent p-0 text-[16px] font-extrabold tabular-nums text-ink focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
              </span>
            </Field>
          )}

          {/* Live: the discount, and what the teacher earns at the new price. */}
          {cls && newPrice !== null && newPrice >= 0 && newPrice < base ? (
            <div className="flex flex-col gap-[2px] rounded-ds-card bw-hair border-border bg-surface-card p-ds-card" aria-live="polite">
              <p className="m-0 text-[18px] font-extrabold text-ink">
                {free ? 'Free' : kind === 'promotion' ? `New price ${ttd(newPrice)}` : `${pctOff}% off`}
              </p>
              {atNew ? (
                <p className="m-0 text-[14px] leading-[20px] text-ink">
                  {free
                    ? 'You earn nothing for this student while the scholarship lasts.'
                    : `You earn ${ttd(atNew.payout)} per payment at this price (iTutor's ${round2(rate * 100)}% is ${ttd(atNew.commission)}).`}
                </p>
              ) : null}
              <p className="m-0 text-[13px] text-ink-muted">
                At the full price you earn {ttd(atBase.payout)}. Card fees are added on top for the family, not taken from you.
              </p>
            </div>
          ) : null}

          {monthly && !free ? (
            <section className="flex flex-col gap-ds-2" role="radiogroup" aria-label="How many payments does it cover?">
              <span className="text-[14px] font-extrabold text-ink">How many payments does it cover?</span>
              <Choice selected={effectiveMode === 'first'} onSelect={() => setMode('first')} title="First payment only" />
              <Choice selected={effectiveMode === 'months'} onSelect={() => setMode('months')} title="First">
                <span className="flex items-center gap-ds-1" onClick={(e) => e.stopPropagation()}>
                  <NumberInput
                    type="number"
                    inputMode="numeric"
                    min={2}
                    max={24}
                    value={monthsText}
                    onFocus={() => setMode('months')}
                    onChange={(e) => {
                      setMode('months');
                      setMonthsText(e.target.value);
                    }}
                    aria-label="Number of months"
                    className="h-[38px] w-[64px] rounded-ds-btn bw-hair border-border-strong bg-surface-card px-ds-2 text-center text-[15px] font-extrabold tabular-nums text-ink focus:outline-none"
                  />
                  <span className="text-[14px] font-bold text-ink">months</span>
                </span>
              </Choice>
              <Choice selected={effectiveMode === 'every'} onSelect={() => setMode('every')} title="Every payment" />
            </section>
          ) : null}
          {monthly && free ? (
            <p className="m-0 text-[13px] text-ink-muted">A free scholarship covers every payment. No card is taken.</p>
          ) : null}

          {kind !== 'scholarship' ? (
            <Field
              label={kind === 'promotion' ? 'Ends on' : 'Expiry date (optional)'}
              hint={
                kind === 'promotion'
                  ? 'Families who join by the end of this day get the discount.'
                  : 'After this day the link no longer gives the discount.'
              }
            >
              <DateInput type="date" min={todayInput()} value={expiry} onChange={(e) => setExpiry(e.target.value)} className={inputCls} />
            </Field>
          ) : null}

          {kind === 'coupon' ? (
            <Field label="Max number of uses (optional)" hint="Leave empty for no limit. A use counts when a family pays.">
              <NumberInput
                type="number"
                inputMode="numeric"
                min={1}
                value={maxUsesText}
                onChange={(e) => setMaxUsesText(e.target.value)}
                className={inputCls}
              />
            </Field>
          ) : null}

          {error ? (
            <p role="alert" className="m-0 rounded-ds-card bw-hair border-danger bg-danger-soft p-ds-3 text-[14px] font-bold text-ink">
              {error}
            </p>
          ) : problem && (priceText || pctText) ? (
            <p className="m-0 text-[13px] font-bold text-ink-muted">{problem}</p>
          ) : null}
        </div>
      )}
    </Sheet>
  );
}

/* ─── Lists ───────────────────────────────────────────── */

function itemPriceLine(it: Item, cls: ClassOption | undefined): string {
  const base = cls?.base_price ?? null;
  const covers = cls?.one_time ? '' : ` · ${durationPhrase(it.price_duration_months)}`;
  if (it.new_price_ttd !== null) {
    if (it.new_price_ttd === 0) return 'Free';
    return `${ttd(it.new_price_ttd)}${base ? ` instead of ${ttd(base)}` : ''} · ${it.discount}% off${covers}`;
  }
  return `${it.discount}% off${covers}`;
}

function statusTag(it: Item): ReactNode {
  if (!it.active) return <Tag tone="outline">Off</Tag>;
  if (it.kind === 'scholarship' && it.redeemed_at) return <Tag tone="brand">Used</Tag>;
  if (it.kind === 'coupon' && it.max_uses && it.use_count >= it.max_uses) return <Tag tone="warning">Used up</Tag>;
  if (!it.live) return <Tag tone="outline">Ended</Tag>;
  return <Tag tone="brand">Active</Tag>;
}

function ItemRow({
  it,
  cls,
  first,
  onTurnOff,
  onSend,
  busy,
}: {
  it: Item;
  cls: ClassOption | undefined;
  first: boolean;
  onTurnOff: (it: Item) => void;
  onSend: (it: Item) => void;
  busy: boolean;
}) {
  const heading =
    it.kind === 'coupon'
      ? `${it.class_name} · ${it.code}`
      : it.kind === 'scholarship'
        ? `${it.student?.name ?? 'Student'} · ${it.class_name}`
        : it.class_name;
  const details: string[] = [itemPriceLine(it, cls)];
  if (it.kind === 'coupon') details.push(`${it.use_count}${it.max_uses ? ` of ${it.max_uses}` : ''} used`);
  if (it.kind === 'early-bird' && it.student_cap) details.push(`First ${it.student_cap} students`);
  if (it.expires_at) details.push(`${new Date(it.expires_at) > new Date() ? 'Until' : 'Ended'} ${fmtDate(it.expires_at)}`);
  else if (it.kind === 'coupon' || it.kind === 'open-ended') details.push('No expiry');

  const usable = it.active && it.live && !(it.kind === 'coupon' && it.max_uses && it.use_count >= it.max_uses);

  return (
    <li className={cn('flex flex-col gap-ds-2 px-ds-card py-ds-3', !first && 'bw-t-hair border-line-soft')}>
      <div className="flex items-start gap-ds-3">
        <div className="min-w-0 flex-1">
          <p className="m-0 break-words text-[15px] font-extrabold text-ink">{heading}</p>
          <p className="m-0 mt-[2px] text-[13px] leading-[18px] text-ink-muted">{details.join(' · ')}</p>
        </div>
        {statusTag(it)}
      </div>
      {it.active ? (
        <div className="flex flex-wrap items-center gap-ds-2">
          {it.kind === 'coupon' && it.code && usable ? (
            <ShareLinkButtons url={couponUrl(it.group_id, it.code)} title={`A coupon for ${it.class_name} on iTutor`} />
          ) : null}
          {usable && !(it.kind === 'scholarship' && !it.student) ? (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => onSend(it)}>
              <ChatCircle size={18} weight="bold" aria-hidden />
              {it.kind === 'scholarship' && it.student ? `Send to ${it.student.name.split(' ')[0]}` : 'Send in Messages'}
            </Button>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={() => onTurnOff(it)}
            className="ds-press inline-flex min-h-[44px] items-center rounded-ds-btn px-ds-3 text-[14px] font-extrabold text-danger disabled:opacity-45"
          >
            Turn off
          </button>
        </div>
      ) : null}
    </li>
  );
}

function Section({
  title,
  empty,
  items,
  classes,
  onTurnOff,
  onSend,
  busyId,
}: {
  title: string;
  empty: string;
  items: Item[];
  classes: ClassOption[];
  onTurnOff: (it: Item) => void;
  onSend: (it: Item) => void;
  busyId: string | null;
}) {
  return (
    <section className="flex flex-col gap-ds-2">
      <h2 className="m-0 font-display text-[18px] font-extrabold text-ink">{title}</h2>
      {items.length === 0 ? (
        <p className="m-0 text-[14px] text-ink-muted">{empty}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col overflow-hidden rounded-ds-card bw-hair border-border bg-surface-card p-0">
          {items.map((it, i) => (
            <ItemRow
              key={it.id}
              it={it}
              cls={classes.find((c) => c.id === it.group_id)}
              first={i === 0}
              onTurnOff={onTurnOff}
              onSend={onSend}
              busy={busyId === it.id}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/* ─── The screen ──────────────────────────────────────── */

export default function TutorCouponsV2() {
  const router = useRouter();
  const { profile, loading } = useProfile();
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [sheet, setSheet] = useState<Kind | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && (!profile || profile.role !== 'tutor')) router.push('/login');
  }, [loading, profile, router]);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/tutor/coupons', { cache: 'no-store' });
      if (!res.ok) throw new Error('load');
      setData((await res.json()) as Data);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    if (profile?.id) void load();
  }, [profile?.id, load]);

  const turnOff = async (it: Item) => {
    const what = it.kind === 'coupon' ? 'coupon' : it.kind === 'scholarship' ? 'scholarship' : 'promotion';
    if (!window.confirm(`Turn this ${what} off? New checkouts stop getting the discount. Anyone already paying keeps their price.`)) return;
    setBusyId(it.id);
    setNote(null);
    const res = await fetch(`/api/tutor/coupons/${it.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: false }),
    }).catch(() => null);
    setBusyId(null);
    if (!res || !res.ok) {
      setNote('Could not turn it off. Please try again.');
      return;
    }
    await load();
  };

  // "Send in Messages": open (or start) the chat and post the class card.
  const [sendItem, setSendItem] = useState<Item | null>(null);
  const [sendStudents, setSendStudents] = useState<Student[] | null>(null);
  const [sendQuery, setSendQuery] = useState('');
  const sendTo = async (it: Item, student: { id: string; name: string }) => {
    if (!profile?.id) return;
    setBusyId(it.id);
    setNote(null);
    try {
      const conv = await getOrCreateConversation(profile.id, student.id);
      const kind = it.kind === 'scholarship' ? 'scholarship' : it.kind === 'coupon' ? 'coupon' : 'class';
      const coupon = it.kind === 'coupon' ? it.code : null;
      const text = `${offerIntro({ groupId: it.group_id, className: it.class_name, coupon, kind }, student.name.split(' ')[0])}\n${offerLinkFor(it.group_id, coupon)}`;
      await sendMessage(conv, profile.id, text);
      router.push(`/tutor/messages/${conv}`);
    } catch (e) {
      setNote(e instanceof Error && e.message ? e.message : 'Could not send it. Please try again.');
      setBusyId(null);
    }
  };
  const startSend = (it: Item) => {
    if (it.kind === 'scholarship' && it.student) {
      void sendTo(it, it.student);
      return;
    }
    setSendItem(it);
    setSendQuery('');
    if (!sendStudents) {
      fetch('/api/tutor/coupons/students', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error('load'))))
        .then((j) => setSendStudents(j.students ?? []))
        .catch(() => setSendStudents([]));
    }
  };

  const items = data?.items ?? [];
  const coupons = items.filter((i) => i.kind === 'coupon');
  const scholarships = items.filter((i) => i.kind === 'scholarship');
  const promotions = items.filter((i) => ['time-limited', 'open-ended', 'early-bird'].includes(i.kind));
  const noClasses = data !== null && data.classes.length === 0;

  const actions: Array<{ kind: Kind; icon: ReactNode; title: string; body: string }> = [
    { kind: 'coupon', icon: <Ticket size={20} weight="bold" />, title: 'Create a coupon', body: 'A new price for one class, shared as a link.' },
    { kind: 'scholarship', icon: <GraduationCap size={20} weight="bold" />, title: 'Give a scholarship', body: 'One student’s own price, down to free.' },
    { kind: 'promotion', icon: <Megaphone size={20} weight="bold" />, title: 'Run a promotion', body: 'A percentage off for everyone, until a date.' },
  ];

  return (
    <TutorV2Shell title="Coupons & promotions" width="wide">
      <div className="flex max-w-[760px] flex-col gap-ds-5">
        <header className="flex flex-col gap-ds-1">
          <h1 className="m-0 font-display text-[28px] font-extrabold leading-tight text-ink">Coupons & promotions</h1>
          <p className="m-0 text-[15px] text-ink-muted">
            Lower a price for a link, one student or everyone for a while. You always see what you will earn first.
          </p>
        </header>

        {data?.schema_missing ? (
          <Card tone="alert" title="Not switched on yet" body="Coupons need a database update that has not been applied on this environment." />
        ) : null}
        {loadError ? <Card tone="alert" title="Could not load your coupons" body="Refresh the page to try again." /> : null}
        {note ? (
          <p role="alert" className="m-0 text-[14px] font-bold text-danger">
            {note}
          </p>
        ) : null}

        <div className="grid grid-cols-1 gap-ds-3 md:grid-cols-3">
          {actions.map((a) => (
            <button
              key={a.kind}
              type="button"
              disabled={!data || noClasses || Boolean(data?.schema_missing)}
              onClick={() => setSheet(a.kind)}
              className="ds-press flex flex-col items-start gap-ds-2 rounded-ds-card bw-hair border-border bg-surface-card p-ds-card text-left cursor-pointer disabled:cursor-default disabled:opacity-45"
            >
              <span aria-hidden className="flex size-[36px] items-center justify-center rounded-ds-sm bg-brand text-ink">
                {a.icon}
              </span>
              <span className="text-[16px] font-extrabold text-ink">{a.title}</span>
              <span className="text-[13px] leading-[18px] text-ink-muted">{a.body}</span>
            </button>
          ))}
        </div>
        {noClasses ? (
          <p className="m-0 text-[14px] text-ink-muted">You need a paid class first: there is nothing to discount on a free one.</p>
        ) : null}

        {data === null && !loadError ? (
          <div aria-busy className="flex flex-col gap-ds-2">
            <div className="h-16 animate-pulse rounded-ds-card bg-surface-sunken" />
            <div className="h-16 animate-pulse rounded-ds-card bg-surface-sunken" />
          </div>
        ) : data ? (
          <>
            <Section
              title="Coupons"
              empty="No coupons yet."
              items={coupons}
              classes={data.classes}
              onTurnOff={(it) => void turnOff(it)}
              onSend={startSend}
              busyId={busyId}
            />
            <Section
              title="Scholarships"
              empty="No scholarships yet."
              items={scholarships}
              classes={data.classes}
              onTurnOff={(it) => void turnOff(it)}
              onSend={startSend}
              busyId={busyId}
            />
            <Section
              title="Promotions"
              empty="No promotions yet."
              items={promotions}
              classes={data.classes}
              onTurnOff={(it) => void turnOff(it)}
              onSend={startSend}
              busyId={busyId}
            />
          </>
        ) : null}
      </div>

      {sheet && data ? (
        <CreateSheet kind={sheet} data={data} onClose={() => setSheet(null)} onCreated={() => void load()} />
      ) : null}

      <Sheet
        open={sendItem !== null}
        onClose={() => setSendItem(null)}
        title={sendItem ? `Send ${sendItem.kind === 'coupon' ? `coupon ${sendItem.code}` : sendItem.class_name}` : 'Send in Messages'}
      >
        <div className="flex flex-col gap-ds-3">
          <p className="m-0 text-[14px] text-ink-muted">
            Posts a card in your chat with the student: the class, today’s price with the discount, places left and a
            button to join. The card always reads the live class, so it never promises an old price.
          </p>
          <input
            type="search"
            value={sendQuery}
            onChange={(e) => setSendQuery(e.target.value)}
            placeholder="Search your students"
            aria-label="Search your students"
            className="h-11 w-full rounded-ds-sm bw-hair border-ink bg-surface-card px-ds-3 text-[15px] text-ink placeholder:text-ink-muted"
          />
          {sendStudents === null ? (
            <div aria-busy className="h-[120px] animate-pulse rounded-ds-sm bg-surface-sunken" />
          ) : sendStudents.length === 0 ? (
            <p className="m-0 text-[14px] text-ink-muted">
              No students yet. Share the coupon link instead, or message a student from your class page.
            </p>
          ) : (
            <ul className="m-0 flex max-h-[50vh] list-none flex-col gap-ds-2 overflow-y-auto p-0">
              {sendStudents
                .filter((st) => !sendQuery.trim() || st.name.toLowerCase().includes(sendQuery.trim().toLowerCase()))
                .map((st) => (
                  <li key={st.id}>
                    <button
                      type="button"
                      disabled={busyId === sendItem?.id}
                      onClick={() => sendItem && void sendTo(sendItem, st)}
                      className="flex w-full items-center justify-between gap-ds-3 rounded-ds-sm bw-hair border-border bg-surface-card px-ds-3 py-ds-2 text-left cursor-pointer disabled:opacity-50"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[15px] font-extrabold text-ink">{st.name}</span>
                        <span className="block truncate text-[13px] text-ink-muted">
                          {st.classes.map((c) => c.name).join(', ') || 'Not in a class yet'}
                        </span>
                      </span>
                      <ChatCircle size={20} weight="bold" aria-hidden className="shrink-0 text-ink" />
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </div>
      </Sheet>
    </TutorV2Shell>
  );
}
