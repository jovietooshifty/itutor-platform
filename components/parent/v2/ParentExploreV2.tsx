'use client';

/**
 * ParentExploreV2 — the Explore frames: "Explore: group classes" and
 * "Explore: 1:1 tutors".
 *
 * WHY THIS IS A SEPARATE FILE AND NOT AN EDIT TO ExploreMarketplace.
 * The catalogue, its filters and its gating are 1,698 lines that also serve
 * the LIVE student marketplace, and that file carries `@ts-nocheck` on line
 * one — so nothing written inside it is type-checked. Restyling in place
 * would have put every new line beyond the compiler's reach, in a file whose
 * other consumer is in production.
 *
 * So the data stays where it is and only the presentation moves. Explore
 * renders this component instead of its own markup when the viewer is a
 * parent and the new UI is on, and passes in the lists it has ALREADY
 * filtered. There is still exactly one catalogue, one filter pipeline and one
 * set of visibility rules — which is what SCREEN_MAP logic row 3 requires —
 * and every line below is type-checked.
 *
 * The props are structural subsets of the marketplace's own `GroupLesson` and
 * `Tutor` types rather than imports of them: importing from a `@ts-nocheck`
 * module would re-export `any` and quietly switch the checking off again.
 */

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Clock, Users as UsersIcon } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { DsIcon } from '@/components/ui/icons';
import { Tag } from '@/components/ui/Tag';
import { Segmented } from '@/components/ui/Segmented';
import { classSizeBand } from '@/lib/utils/classCapacity';
import { isDefaultThumbnail } from '@/lib/defaultThumbnails';
import { scheduleCardParts, type ScheduleEntry } from '@/lib/utils/scheduleFormat';
import { fmtTTD } from '@/lib/utils/formatCurrency';
import { initials } from '@/lib/utils/initials';
import { PAUSED_LISTING_LINE } from '@/lib/classes/classBreak';
import { classTypeLine } from '@/lib/classes/classTypeLine';
import '@/components/ui/ds-tokens.css';

export type ExploreTab = 'lessons' | 'tutors';

/** What a class card needs. A structural subset of the marketplace's GroupLesson. */
export interface ExploreLesson {
  id: string;
  title: string;
  tutor: string;
  tutorAvatar: string | null;
  subject: string;
  /** "CSEC", "Form 4"…; shown before the subject unless already in it. */
  level?: string;
  monthlyPrice: number;
  /** A crash course's one-time fee; when set the card reads "TT$X total · Pay once". */
  coursePrice?: number | null;
  /** Compact recurring line ("Mon & Tue · 6:00 PM"), or '' when there is none. */
  day: string;
  time: string;
  coverImage?: string | null;
  /** Tailwind gradient pair, used when a class has no cover image. */
  color?: string;
  /** The class's own average rating, null when nobody has rated it. */
  classRating?: number | null;
  classReviews?: number;
  /** Students in the class; the card shows it as a band, never the number. */
  seats?: { taken: number; total?: number | null };
  /** Weekly pattern: drives the day pill and the time on the card. */
  scheduleEntries?: ScheduleEntry[];
  /** True when `day` is the compact line built from scheduleEntries. */
  hasCompactSchedule?: boolean;
  /** Tutor break (Pause class): listed, but not taking new students. */
  classBreak?: { closedToNewStudents: boolean; until: string | null } | null;
}

/** What a tutor card needs. A structural subset of the marketplace's Tutor. */
export interface ExploreTutor {
  id: string;
  full_name: string;
  display_name: string | null;
  avatar_url: string | null;
  school?: string | null;
  institution_name?: string | null;
  subjects: Array<{ name: string; curriculum: string; price_per_hour_ttd: number }>;
  average_rating: number | null;
  total_reviews: number;
}

export interface ParentExploreV2Props {
  tab: ExploreTab;
  onTabChange: (tab: ExploreTab) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  chips: string[];
  activeChip: string;
  onChipChange: (chip: string) => void;
  lessons: ExploreLesson[];
  tutors: ExploreTutor[];
  /** Ids the viewer's children are already in — drives the ENROLLED tag. */
  enrolledIds: Set<string>;
  loadingLessons: boolean;
  loadingTutors: boolean;
  classHref: (id: string) => string;
  enrolledClassHref: (id: string) => string;
  tutorHref: (id: string) => string;
  filtersApplied: boolean;
  onOpenFilters: () => void;
  /** Clears search, chip and filters together. */
  onClearSearch: () => void;
}

/* ── money and text ──────────────────────────────────────────────────── */

function ttd(amount: number): string {
  // The app-wide formatter: whole dollars as "TT$1,250", anything else with
  // its cents ("TT$187.50"). Rounding here made a TT$187.50 class read
  // TT$188 on Explore and TT$187.5 on the tutor's profile (break-ui #9).
  return fmtTTD(amount);
}

function tutorName(t: ExploreTutor): string {
  return t.display_name?.trim() || t.full_name;
}

/**
 * "CAPE & CSEC Economics" — the frame's second line. Curricula are joined
 * because a tutor commonly teaches one subject at two levels, and the subject
 * is what the parent is scanning for.
 */
function subjectSummary(t: ExploreTutor): { text: string; extra: string } {
  if (!t.subjects.length) return { text: '', extra: '' };
  const curricula = Array.from(new Set(t.subjects.map((s) => s.curriculum).filter(Boolean)));

  // The stored subject name ALREADY begins with its curriculum — "CSEC
  // Biology", "SEA Maths". Printing the curriculum list in front of it
  // unchanged produces "CSEC CSEC Biology", and for a tutor teaching one
  // subject at two levels, "CAPE & CSEC CAPE Biology, CSEC Biology". Strip the
  // prefix so the two halves compose the way the frame reads them: the levels
  // once, then the subject. "CAPE Biology" + "CSEC Biology" collapses to one
  // "Biology", giving "CAPE & CSEC Biology".
  const names = Array.from(
    new Set(
      t.subjects
        .map((s) => {
          const name = (s.name || '').trim();
          const prefix = (s.curriculum || '').trim();
          if (!prefix) return name;
          const re = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\\s:–-]*', 'i');
          return name.replace(re, '').trim() || name;
        })
        .filter(Boolean)
    )
  );

  const lead = names.slice(0, 2).join(', ');
  // Returned apart from the text so the card can keep it visible when the
  // line truncates: "+4" was the part an ellipsis cut off (break-ui #6).
  const extra = names.length > 2 ? `+${names.length - 2}` : '';
  return { text: [curricula.join(' & '), lead].filter(Boolean).join(' '), extra };
}

/**
 * The rate a tutor card shows: the lowest PAID hourly rate. A TT$0 subject
 * only wins when every rate is 0, and the card then says "Free" rather than
 * "TT$0 /hr", which read as a mistake (break-ui #10). A tutor with one free
 * subject and paid ones still shows the paid price.
 */
function lowestRate(t: ExploreTutor): number | null {
  const rates = t.subjects.map((s) => s.price_per_hour_ttd).filter((n) => typeof n === 'number' && n >= 0);
  if (!rates.length) return null;
  const paid = rates.filter((n) => n > 0);
  return paid.length ? Math.min(...paid) : 0;
}

/**
 * The frame's third line on a tutor card reads "15+ years teaching".
 *
 * THERE IS NO SUCH FIELD. Nothing in `profiles`, the tutor settings form or
 * the marketplace query records years of experience; the only place it exists
 * is inside the free-text bio. Rather than invent a number on a page parents
 * use to choose who teaches their child, this line carries the strongest real
 * signal available, in that order of preference. When a tutor has none of it
 * the line is dropped rather than filled with a placeholder.
 */
function credibilityLine(t: ExploreTutor): string | null {
  if (t.total_reviews > 0 && t.average_rating !== null) {
    const reviews = t.total_reviews === 1 ? '1 review' : `${t.total_reviews} reviews`;
    return `${t.average_rating.toFixed(1)} · ${reviews}`;
  }
  return t.institution_name?.trim() || t.school?.trim() || null;
}

/* ── pieces ──────────────────────────────────────────────────────────── */

function SegmentedTabs({ tab, onTabChange }: Pick<ParentExploreV2Props, 'tab' | 'onTabChange'>) {
  return (
    <Segmented<ExploreTab>
      label="Explore"
      value={tab}
      onChange={onTabChange}
      options={[
        { id: 'lessons', label: <><DsIcon name="users" size={18} />Group classes</> },
        { id: 'tutors', label: <><DsIcon name="classes" size={18} />1:1 tutors</> },
      ]}
    />
  );
}

function SearchRow({
  searchQuery,
  onSearchChange,
  filtersApplied,
  onOpenFilters,
}: Pick<ParentExploreV2Props, 'searchQuery' | 'onSearchChange' | 'filtersApplied' | 'onOpenFilters'>) {
  return (
    <div className="flex gap-ds-2">
      <div className="relative flex-1">
        <span className="pointer-events-none absolute left-ds-3 top-1/2 -translate-y-1/2 text-ink-muted">
          <DsIcon name="search" size={18} />
        </span>
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Tutor, subject or class"
          aria-label="Search by tutor, subject or class"
          className={cn(
            'h-[44px] w-full rounded-ds-card bw-hair border-border bg-surface-card',
            'pl-[38px] pr-ds-3 font-body text-[14px] text-ink placeholder:text-ink-muted',
            'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink'
          )}
        />
      </div>
      <button
        type="button"
        onClick={onOpenFilters}
        className={cn(
          'flex h-[44px] shrink-0 items-center gap-ds-2 rounded-ds-card bw-hair bg-surface-card',
          'px-ds-3 font-body text-[14px] font-extrabold text-ink cursor-pointer',
          'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink',
          filtersApplied ? 'border-ink' : 'border-border'
        )}
      >
        <DsIcon name="filters" size={18} />
        Filters
        {filtersApplied ? <span className="h-[6px] w-[6px] rounded-ds-full bg-brand" aria-hidden /> : null}
      </button>
    </div>
  );
}

function ChipRow({ chips, activeChip, onChipChange }: Pick<ParentExploreV2Props, 'chips' | 'activeChip' | 'onChipChange'>) {
  return (
    // Horizontally scrollable, and the scrollbar is hidden rather than styled:
    // the frame shows the row bleeding off the right edge as the affordance.
    <div className="-mx-ds-4 overflow-x-auto px-ds-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {/* pr-ds-4: the last chip stopped flush against the screen edge. */}
      <div className="flex w-max gap-ds-2 pr-ds-4">
        {chips.map((c) => {
          const active = activeChip === c;
          return (
            <button
              key={c}
              type="button"
              aria-pressed={active}
              onClick={() => onChipChange(c)}
              className={cn(
                'ds-press inline-flex min-h-[44px] items-center rounded-ds-full bw-hair px-ds-3 py-[7px] font-body text-[13px] font-extrabold cursor-pointer',
                'whitespace-nowrap focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink',
                active ? 'bg-ink border-ink text-on-ink' : 'bg-surface-card border-border text-ink'
              )}
            >
              {c}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function CountRow({ left, right }: { left: string; right?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between">
      <p className="font-body text-[13px] text-ink-muted">{left}</p>
      {right ? <p className="font-body text-[13px] text-ink-muted">{right}</p> : null}
    </div>
  );
}

/** "Chemistry crash course" -> "CC", "n" -> "N". Letters and digits only. */
function monogram(title: string): string {
  const words = title
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  return words.slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '·';
}


/**
 * The cover, 4:1 like every tutor banner, so a banner shows WHOLE with no
 * crop and no blur (owner, 1 Dec 2026); a bottom scrim keeps the pills legible. Without
 * a banner, or when it fails to load: the yellow block with the title's
 * monogram.
 */
function LessonCover({ image, title }: { image?: string | null; title: string }) {
  const [failed, setFailed] = useState(false);
  const photo = !!image && !failed && !isDefaultThumbnail(image);
  if (photo) {
    return (
      <>
        {/* eslint-disable-next-line @next/next/no-img-element -- class banners are user uploads */}
        <img
          src={image!}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          className="ds-class-card-bg absolute inset-0 h-full w-full object-cover"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/35 to-transparent to-55%"
        />
      </>
    );
  }
  return (
    <>
      <span aria-hidden className="ds-class-card-bg absolute inset-0 bg-accent-yellow" />
      <span
        aria-hidden
        className="pointer-events-none absolute -bottom-[16px] -right-[4px] select-none font-display text-[88px] font-extrabold leading-none tracking-[-0.05em] text-[#e3a40f]"
      >
        {monogram(title)}
      </span>
    </>
  );
}

/**
 * The Explore class card (owner spec, 1 Dec 2026): a cover with the rating
 * (or "New") and day pills, the title, tutor and price, and a meta row (time,
 * class size) pinned to the bottom so cards in a row line up.
 */
export function LessonCard({
  lesson,
  enrolled,
  href,
  index = 0,
}: {
  lesson: ExploreLesson;
  enrolled: boolean;
  href: string;
  index?: number;
}) {
  const [avatarFailed, setAvatarFailed] = useState(false);
  const parts = scheduleCardParts(lesson.scheduleEntries);
  // A class with only a free-text schedule (schedule_display) gets no day
  // pill; its text stands in for the time.
  const time = parts.time ?? (lesson.hasCompactSchedule ? null : lesson.day.trim() || null);
  const size = classSizeBand(lesson.seats?.taken);
  const rated = lesson.classRating != null && (lesson.classReviews ?? 0) > 0;
  // A crash course is paid once: its fee is the price, with no "/mo".
  const courseFee = (lesson.coursePrice ?? 0) > 0 ? Number(lesson.coursePrice) : 0;
  const free = !(lesson.monthlyPrice > 0) && !courseFee;
  const tutor = lesson.tutor?.trim();
  // "Chemistry · Form 4". The level is added only when the subject name does not
  // already carry it (stored names often start with the curriculum).
  const subject = (lesson.subject || '').trim();
  const level = (lesson.level || '').trim();
  const subjectLine =
    subject && subject !== 'General'
      ? level && !subject.toLowerCase().includes(level.toLowerCase())
        ? `${subject} · ${level}`
        : subject
      : null;

  const label = [
    lesson.title,
    subjectLine,
    rated
      ? `rated ${lesson.classRating!.toFixed(1)} from ${lesson.classReviews} review${lesson.classReviews === 1 ? '' : 's'}`
      : 'new',
    enrolled ? 'enrolled' : free ? 'free' : courseFee ? `${ttd(courseFee)} total, paid once` : `${ttd(lesson.monthlyPrice)} a month`,
    tutor || null,
    [parts.days, time].filter(Boolean).join(' ') || 'schedule to be announced',
    size.title.toLowerCase(),
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="ds-class-card-wrap ds-rise flex" style={{ ['--i' as string]: Math.min(index, 8) }}>
      <Link
        href={href}
        aria-label={label}
        className="ds-class-card flex flex-1 flex-col rounded-[20px] bg-white p-[6px] text-ink no-underline"
      >
        <div className="relative aspect-[4/1] overflow-hidden rounded-[14px]">
          <LessonCover image={lesson.coverImage} title={lesson.title} />
          {rated ? (
            <span className="absolute right-[10px] top-[10px] z-[1] inline-flex items-center gap-[5px] rounded-ds-full bg-white px-[11px] py-[5px] font-body text-[15px] font-semibold tabular-nums text-ink shadow-[0_1px_3px_rgb(15_36_24/0.18)]">
              <span aria-hidden className="font-normal text-[#f5a300]">
                ★
              </span>
              {lesson.classRating!.toFixed(1)}
              <span className="text-[12px] font-normal text-ink-muted">({lesson.classReviews})</span>
            </span>
          ) : (
            <span className="absolute right-[10px] top-[10px] z-[1] rounded-ds-full bg-ink px-[10px] py-[5px] font-body text-[12px] font-semibold text-white">
              New
            </span>
          )}
          {parts.days ? (
            <span className="absolute bottom-[10px] left-[10px] z-[1] rounded-ds-full bg-ink px-[11px] py-[5px] font-body text-[12px] font-semibold text-white">
              {parts.days}
            </span>
          ) : null}
        </div>

        <div className="flex flex-1 flex-col px-[10px] pb-[8px] pt-[12px]">
          {/* Enrolled sits here, not on the cover: a 4:1 cover on a phone is
              ~69px tall, and a top-left Enrolled pill collided with the
              bottom-left day pill (break-ui #8). */}
          {subjectLine || enrolled ? (
            <div className="mb-[4px] flex min-w-0 items-center gap-[6px]">
              {enrolled ? (
                <span className="flex-none rounded-ds-full bg-brand px-[8px] py-[2px] font-body text-[11px] font-semibold text-ink">
                  Enrolled
                </span>
              ) : null}
              {subjectLine ? (
                <p className="m-0 min-w-0 truncate font-body text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-muted">
                  {subjectLine}
                </p>
              ) : null}
            </div>
          ) : null}
          <h3 className="m-0 line-clamp-2 font-display text-[18px] font-bold leading-[1.2] tracking-[-0.015em] text-ink [text-wrap:balance]">
            {lesson.title}
          </h3>
          {lesson.classBreak?.closedToNewStudents && !enrolled ? (
            <div className="mt-[6px]">
              <Tag tone="outline">{PAUSED_LISTING_LINE}</Tag>
            </div>
          ) : null}

          <div className="mt-[10px] flex items-center justify-between gap-[10px]">
            {tutor ? (
              <span className="flex min-w-0 items-center gap-ds-2 font-body text-[13px] text-ink-muted">
                <span className="flex h-[24px] w-[24px] flex-none items-center justify-center overflow-hidden rounded-ds-full bg-ink font-body text-[11px] font-semibold text-white">
                  {lesson.tutorAvatar && !avatarFailed ? (
                    // eslint-disable-next-line @next/next/no-img-element -- avatar
                    <img
                      src={lesson.tutorAvatar}
                      alt=""
                      onError={() => setAvatarFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    initials(tutor)
                  )}
                </span>
                <span className="truncate">{tutor}</span>
              </span>
            ) : (
              <span />
            )}
            <span className="flex-none whitespace-nowrap font-body text-[20px] font-bold tabular-nums tracking-[-0.02em] text-ink">
              {free ? (
                'Free'
              ) : (
                <>
                  {ttd(courseFee || lesson.monthlyPrice)}
                  <small className="ml-[2px] text-[13px] font-normal tracking-normal text-ink-muted">
                    {courseFee ? ' total · Pay once' : '/mo'}
                  </small>
                </>
              )}
            </span>
          </div>

          <div className="mt-auto flex flex-wrap items-center justify-between gap-x-ds-3 gap-y-[4px] pt-[12px] font-body text-[13px] tabular-nums text-ink-muted">
            <span className="inline-flex min-w-0 items-center gap-[6px]">
              <Clock size={15} aria-hidden className="flex-none" />
              {time ? (
                <span className="truncate">{time}</span>
              ) : (
                <span className="text-ink-muted/75">Schedule to be announced</span>
              )}
            </span>
            <span className="inline-flex items-center gap-[6px]" title={size.title}>
              <UsersIcon size={15} aria-hidden className="flex-none" />
              {size.label} students
            </span>
          </div>
        </div>
      </Link>
    </div>
  );
}

function TutorCard({ tutor, href, index = 0 }: { tutor: ExploreTutor; href: string; index?: number }) {
  const rate = lowestRate(tutor);
  const subjects = subjectSummary(tutor);
  const credibility = credibilityLine(tutor);
  const isNew = tutor.total_reviews === 0;
  const name = tutorName(tutor);
  const [avatarFailed, setAvatarFailed] = useState(false);

  return (
    <Link
      href={href}
      className={cn(
        'ds-press ds-rise flex gap-ds-3 rounded-ds-card bw-hair border-border bg-surface-card p-ds-card',
        'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink'
      )}
      style={{ ['--i' as string]: Math.min(index, 8) }}
    >
      {tutor.avatar_url && !avatarFailed ? (
        // eslint-disable-next-line @next/next/no-img-element -- see LessonCard
        <img
          src={tutor.avatar_url}
          alt=""
          onError={() => setAvatarFailed(true)}
          className="h-[56px] w-[56px] shrink-0 rounded-ds-sm object-cover"
        />
      ) : (
        <span className="flex h-[56px] w-[56px] shrink-0 items-center justify-center rounded-ds-sm bg-surface-sunken font-display text-[18px] font-extrabold text-ink-muted">
          {initials(name, 1)}
        </span>
      )}

      <div className="flex min-w-0 flex-1 flex-col gap-[2px]">
        <div className="flex items-start justify-between gap-ds-3">
          <h3 className="font-display text-[16px] font-extrabold leading-[20px] text-ink">{name}</h3>
          {rate !== null ? (
            <p className="shrink-0 whitespace-nowrap font-body text-[15px] font-extrabold text-ink">
              {rate === 0 ? (
                'Free'
              ) : (
                <>
                  {ttd(rate)}
                  <span className="font-normal text-ink-muted"> /hr</span>
                </>
              )}
            </p>
          ) : null}
        </div>

        {subjects.text ? (
          <p className="flex min-w-0 gap-[4px] font-body text-[13px] text-ink-muted">
            <span className="min-w-0 truncate">{subjects.text}</span>
            {subjects.extra ? <span className="flex-none">{subjects.extra}</span> : null}
          </p>
        ) : null}
        {credibility ? <p className="truncate font-body text-[13px] text-ink-muted">{credibility}</p> : null}

        {isNew ? (
          <span className="mt-ds-1 self-start">
            <Tag tone="brand">New</Tag>
          </span>
        ) : null}
      </div>
    </Link>
  );
}

function Skeleton({ height }: { height: number }) {
  return <div className="animate-pulse rounded-ds-card bg-surface-sunken" style={{ height }} />;
}

/** Frame `160:3406` pairs the message with a way out of it. */
function EmptyState({
  title,
  body,
  onClear,
}: {
  title: string;
  body: string;
  onClear?: () => void;
}) {
  return (
    <div className="rounded-ds-card bw-hair border-border bg-surface-card p-ds-card text-center">
      <p className="font-display text-[16px] font-extrabold text-ink">{title}</p>
      <p className="mt-ds-1 font-body text-[13px] text-ink-muted">{body}</p>
      {onClear ? (
        <button
          type="button"
          onClick={onClear}
          className={cn(
            'mt-ds-3 rounded-ds-btn bw-bold border-ink bg-surface-card px-ds-4 py-ds-2',
            'font-body text-[14px] font-extrabold text-ink cursor-pointer',
            'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink'
          )}
        >
          Clear search
        </button>
      ) : null}
    </div>
  );
}

/**
 * "Load more" under a long list (break-ui #12). Explore used to render every
 * card the API returned at once (up to ~200), which is slow on a phone and a
 * very long scroll. It now shows EXPLORE_PAGE at a time.
 */
const EXPLORE_PAGE = 24;

function LoadMore({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  if (shown >= total) return null;
  return (
    <div className="flex flex-col items-center gap-ds-2 pt-ds-2">
      <p className="m-0 font-body text-[13px] tabular-nums text-ink-muted">
        Showing {shown} of {total}
      </p>
      <button
        type="button"
        onClick={onMore}
        className={cn(
          'rounded-ds-btn bw-bold border-ink bg-surface-card px-ds-4 py-ds-2',
          'font-body text-[14px] font-extrabold text-ink cursor-pointer',
          'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink'
        )}
      >
        Load more
      </button>
    </div>
  );
}

/* ── the screen ──────────────────────────────────────────────────────── */

/** Real class banners from production, for the ?demo=banners preview only. */
const DEMO_BANNERS = [
  'https://nfkrfciozjxrodkusrhh.supabase.co/storage/v1/object/public/avatars/157ee144-4a5d-4f47-ba82-0ab81cb1dc8f/groups/banner-78f095c4-5e72-4163-8e2a-d29827922a83-1786385975324.jpg',
  'https://nfkrfciozjxrodkusrhh.supabase.co/storage/v1/object/public/avatars/171dee3d-6815-430f-8859-bac1c0b4c882/groups/banner-45cc7cd2-5cf4-4be8-b9ab-8c6952075eb0-1786058151246.jpg',
];

export function ParentExploreV2(props: ParentExploreV2Props) {
  const {
    tab, onTabChange, searchQuery, onSearchChange, chips, activeChip, onChipChange,
    lessons, tutors, enrolledIds, loadingLessons, loadingTutors,
    classHref, enrolledClassHref, tutorHref, filtersApplied, onOpenFilters, onClearSearch,
  } = props;

  const showingLessons = tab === 'lessons';
  const loading = showingLessons ? loadingLessons : loadingTutors;
  const enrolledCount = lessons.reduce((n, l) => n + (enrolledIds.has(l.id) ? 1 : 0), 0);
  // Only offer "Clear search" when something is actually narrowing the
  // list -- on a genuinely empty catalogue the button would do nothing.
  const narrowed = searchQuery.trim() !== '' || activeChip !== 'All' || filtersApplied;

  // How many cards are on screen. Back to one page whenever the list itself
  // changes: another tab, search, chip or filter set.
  const [shown, setShown] = useState(EXPLORE_PAGE);
  useEffect(() => {
    setShown(EXPLORE_PAGE);
  }, [tab, searchQuery, activeChip, filtersApplied]);

  // Preview-only: ?demo=banners paints real production banners onto the cards
  // so the owner can judge the cover crop (staging classes have none). Display
  // only; nothing is written anywhere.
  const [demoBanners, setDemoBanners] = useState(false);
  useEffect(() => {
    try {
      setDemoBanners(new URLSearchParams(window.location.search).get('demo') === 'banners');
    } catch {
      /* no window: leave it off */
    }
  }, []);

  return (
    <div className="flex flex-col gap-ds-4">
      <h1 className="ds-page-title">Explore</h1>

      {/* One control bar from lg up; a search box 1,200px wide is a stripe. */}
      <div className="flex flex-col gap-ds-4 lg:flex-row lg:items-center">
        <div className="lg:w-[420px] lg:shrink-0">
          <SegmentedTabs tab={tab} onTabChange={onTabChange} />
        </div>
        <div className="min-w-0 lg:max-w-[560px] lg:flex-1">
          <SearchRow
            searchQuery={searchQuery}
            onSearchChange={onSearchChange}
            filtersApplied={filtersApplied}
            onOpenFilters={onOpenFilters}
          />
        </div>
      </div>

      <ChipRow chips={chips} activeChip={activeChip} onChipChange={onChipChange} />

      {loading ? (
        <div
          className={cn(
            'grid gap-ds-3 lg:gap-ds-4',
            showingLessons
              ? 'grid-cols-[repeat(auto-fill,minmax(min(340px,100%),1fr))]'
              : 'grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))]'
          )}
        >
          <Skeleton height={showingLessons ? 250 : 96} />
          <Skeleton height={showingLessons ? 250 : 96} />
          <Skeleton height={showingLessons ? 250 : 96} />
        </div>
      ) : showingLessons ? (
        <>
          <CountRow
            left={lessons.length === 1 ? '1 class' : `${lessons.length} classes`}
            right={enrolledCount > 0 ? `${enrolledCount} enrolled` : null}
          />
          {lessons.length === 0 ? (
            <EmptyState
              title="No classes match"
              body="Try a different subject, or clear the filters."
              onClear={narrowed ? onClearSearch : undefined}
            />
          ) : (
            // One column on a phone, two on a tablet, three in the 1280 frame
            // (owner asked for three, 2026-11-15). Class cards carry the
            // tutor's 4:1 banner, which is dense with text: at a 300px minimum
            // (four a row) it was ~75px tall and unreadable. A 340px minimum
            // caps the frame at three, with banners ~100px tall.
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(340px,100%),1fr))] gap-ds-3 lg:gap-ds-4">
              {lessons.slice(0, shown).map((l, i) => {
                const enrolled = enrolledIds.has(l.id);
                return (
                  <LessonCard
                    key={l.id}
                    // Each new page staggers in from its own first card.
                    index={i % EXPLORE_PAGE}
                    lesson={demoBanners ? { ...l, coverImage: DEMO_BANNERS[i % DEMO_BANNERS.length] } : l}
                    enrolled={enrolled}
                    href={enrolled ? enrolledClassHref(l.id) : classHref(l.id)}
                  />
                );
              })}
            </div>
          )}
          <LoadMore shown={Math.min(shown, lessons.length)} total={lessons.length} onMore={() => setShown((n) => n + EXPLORE_PAGE)} />
        </>
      ) : (
        <>
          <CountRow left={tutors.length === 1 ? '1 tutor' : `${tutors.length} tutors`} />
          {tutors.length === 0 ? (
            <EmptyState
              title="No tutors match"
              body="Try a different subject, or clear the filters."
              onClear={narrowed ? onClearSearch : undefined}
            />
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] gap-ds-3 lg:gap-ds-4">
              {tutors.slice(0, shown).map((t, i) => (
                <TutorCard key={t.id} index={i % EXPLORE_PAGE} tutor={t} href={tutorHref(t.id)} />
              ))}
            </div>
          )}
          <LoadMore shown={Math.min(shown, tutors.length)} total={tutors.length} onMore={() => setShown((n) => n + EXPLORE_PAGE)} />
        </>
      )}
    </div>
  );
}

export default ParentExploreV2;
