'use client';

/**
 * The questionnaire's results: every class and 1:1 tutor for the level and
 * subjects, narrowed on the spot.
 *
 * Group classes and 1:1 tutors are a switch above the list (owner, 31 Dec
 * 2026). Availability, budget and online or in person are three buttons, each
 * opening a sheet on this screen; the list updates without going back into the
 * questions. Filtering is in memory (lib/finder/filters), so nothing reloads.
 * Only the level asks the server again, because it changes what is listed.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import { Segmented } from '@/components/ui/Segmented';
import { Sheet } from '@/components/parent/v2/Sheet';
import { AVAILABILITY_BLOCKS, type AvailabilityBlock } from '@/lib/matching/availability';
import { DELIVERY_PREFS, type DeliveryPref } from '@/lib/matching/delivery';
import { BUDGET_BANDS, FINDER_LEVEL_LABELS, QUESTIONNAIRE_LEVELS, type CanonicalLevel } from '@/lib/finder/wizard';
import {
  activeFilters,
  classPasses,
  filterToRemove,
  FILTER_NAMES,
  NO_FILTERS,
  NO_LIMIT,
  tutorPasses,
  withoutFilter,
  type ResultFilters,
} from '@/lib/finder/filters';
import { classHref, exploreHref, type FinderRole, type ResultSheet } from '@/lib/finder/links';
import type { ResultClass, ResultTutor } from '@/lib/finder/results';
import { trackClient } from '@/lib/analytics/client';
import { PRODUCT_EVENTS } from '@/lib/analytics/events';
import { cn } from '@/lib/utils';
import { FinderButton, FinderLink, FinderMatchCard, OptionCard, type FinderTone } from './FinderKit';
import ZeroStateCard from './ZeroStateCard';

type View = 'group' | 'one_on_one';
type OpenSheet = ResultSheet | 'level' | null;

const FOCUS =
  'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink';

const BLOCK_LABEL = new Map(AVAILABILITY_BLOCKS.map((b) => [b.value, b.label]));

function budgetShort(value: string): string {
  const max = BUDGET_BANDS.find((b) => b.value === value)?.max ?? null;
  return max === null ? 'No limit' : `Up to $${max}`;
}

function blocksShort(blocks: AvailabilityBlock[]): string {
  const first = BLOCK_LABEL.get(blocks[0]) ?? blocks[0];
  return blocks.length === 1 ? first : `${first} +${blocks.length - 1}`;
}

export interface FinderResultsProps {
  role: FinderRole;
  level: CanonicalLevel | null;
  /** The level the saved run was made with; "tell me" is for that one. */
  runLevel: CanonicalLevel | null;
  subjects: string[];
  classes: ResultClass[];
  tutors: ResultTutor[];
  requestId: string;
  initialSubscribed: boolean;
  notify?: string;
  /** An old link to a removed question screen opens its filter. */
  initialSheet: ResultSheet | null;
}

export default function FinderResults(p: FinderResultsProps) {
  const router = useRouter();
  const pathname = usePathname();
  const tone: FinderTone = p.role === 'parent' ? 'parent' : 'student';

  const [view, setView] = useState<View>(p.classes.length === 0 && p.tutors.length > 0 ? 'one_on_one' : 'group');
  const [filters, setFilters] = useState<ResultFilters>(NO_FILTERS);
  const [sheet, setSheet] = useState<OpenSheet>(p.initialSheet);

  const classes = useMemo(() => p.classes.filter((c) => classPasses(c, filters)), [p.classes, filters]);
  const tutors = useMemo(() => p.tutors.filter((t) => tutorPasses(t, filters)), [p.tutors, filters]);

  const reported = useRef(false);
  useEffect(() => {
    if (reported.current) return;
    reported.current = true;
    trackClient(PRODUCT_EVENTS.FINDER_RESULTS_VIEWED, { classes: p.classes.length, tutors: p.tutors.length });
  }, [p.classes.length, p.tutors.length]);

  const used = (filter: string, value: unknown) =>
    trackClient(PRODUCT_EVENTS.FINDER_FILTER_USED, { filter, value });

  // Availability is picked several at a time, so it is reported once, on close.
  const blocksAtOpen = useRef<string>('');
  const openSheet = (next: OpenSheet) => {
    if (next === 'availability') blocksAtOpen.current = filters.blocks.join();
    setSheet(next);
  };
  const closeSheet = () => {
    if (sheet === 'availability' && filters.blocks.join() !== blocksAtOpen.current) {
      used('availability', filters.blocks);
    }
    setSheet(null);
  };

  const chooseBudget = (value: string) => {
    setFilters((f) => ({ ...f, budget: value }));
    used('budget', value);
    setSheet(null);
  };
  const chooseDelivery = (value: DeliveryPref) => {
    setFilters((f) => ({ ...f, delivery: value }));
    used('delivery', value);
    setSheet(null);
  };
  const chooseView = (value: View) => {
    setView(value);
    used('lesson_type', value);
  };
  const chooseLevel = (value: CanonicalLevel) => {
    setSheet(null);
    if (value === p.level) return;
    used('level', value);
    router.push(`${pathname}?level=${value}`, { scroll: false });
  };

  const isGroup = view === 'group';
  const active = activeFilters(filters);
  // Only the time narrows 1:1 tutors, so only it counts on that side.
  const activeHere = isGroup ? active : active.filter((k) => k === 'availability');
  const shown = isGroup ? classes.length : tutors.length;
  const total = isGroup ? p.classes.length : p.tutors.length;
  const remove = shown === 0 && total > 0
    ? isGroup
      ? filterToRemove(p.classes, filters, classPasses)
      : filterToRemove(p.tutors, filters, tutorPasses)
    : null;
  const noun = (n: number) => (isGroup ? (n === 1 ? 'class' : 'classes') : n === 1 ? 'tutor' : 'tutors');
  const tutorHref = (id: string) => (p.role === 'parent' ? `/parent/tutors/${id}` : `/student/tutors/${id}`);

  return (
    <div className="flex w-full flex-col gap-ds-4">
      <header className="flex flex-col gap-ds-2">
        <h1 className="font-display text-[30px] font-extrabold leading-[1.08] tracking-[-0.3px] text-ink md:text-[34px]">
          {p.role === 'parent' ? 'Classes for your child' : 'Classes for you'}
        </h1>
        <p className="text-[15px] leading-[1.4] text-ink-muted [overflow-wrap:anywhere]">{p.subjects.join(', ')}</p>
        <button
          type="button"
          onClick={() => openSheet('level')}
          className={cn(
            'inline-flex min-h-[44px] items-center gap-[6px] self-start text-[15px] font-extrabold text-ink',
            FOCUS
          )}
        >
          {p.level ? FINDER_LEVEL_LABELS[p.level] : 'Choose a level'}
          <span className="underline underline-offset-2">Change</span>
          <ChevronDown aria-hidden className="size-4" strokeWidth={2.5} />
        </button>
      </header>

      <Segmented<View>
        label="Group classes or 1:1 tutors"
        value={view}
        onChange={chooseView}
        options={[
          { id: 'group', label: `Group classes (${classes.length})` },
          { id: 'one_on_one', label: `1:1 tutors (${tutors.length})` },
        ]}
        className="md:max-w-[420px] [&>button]:min-h-[48px] [&>button]:text-[15px]"
      />

      <section aria-label="Filters" className="flex flex-col gap-ds-2">
        <div className="flex flex-wrap items-center gap-ds-2">
          <FilterButton
            name="Availability"
            value={filters.blocks.length > 0 ? blocksShort(filters.blocks) : null}
            onClick={() => openSheet('availability')}
          />
          {isGroup ? (
            <>
              <FilterButton
                name="Budget"
                value={filters.budget !== NO_LIMIT ? budgetShort(filters.budget) : null}
                onClick={() => openSheet('budget')}
              />
              <FilterButton
                name="Online or in person"
                value={filters.delivery === 'either' ? null : filters.delivery === 'online' ? 'Online' : 'In person'}
                onClick={() => openSheet('delivery')}
              />
            </>
          ) : null}
          {activeHere.length > 0 ? (
            <FinderLink onClick={() => setFilters(NO_FILTERS)} className="text-[14px]">
              Clear filters
            </FinderLink>
          ) : null}
        </div>
        {!isGroup ? (
          <p className="text-[13px] text-ink-muted">1:1 lessons are priced per hour. Budget and format apply to group classes.</p>
        ) : null}
      </section>

      <p className="sr-only" aria-live="polite">
        {shown} {noun(shown)} shown
      </p>

      {total === 0 ? (
        <Nothing
          isGroup={isGroup}
          other={isGroup ? p.tutors.length : p.classes.length}
          onSwitch={() => chooseView(isGroup ? 'one_on_one' : 'group')}
        >
          {isGroup && p.level === p.runLevel ? (
            <ZeroStateCard
              lessonType={null}
              requestId={p.requestId}
              browseHref={exploreHref(p.role)}
              isAnonymous={false}
              role={p.role}
              initialSubscribed={p.initialSubscribed}
              notify={p.notify}
            />
          ) : null}
        </Nothing>
      ) : shown === 0 ? (
        <div className="flex flex-col items-start gap-ds-3 rounded-[10px] bw-bold border-ink bg-surface-card p-ds-4 md:max-w-[560px]">
          <p className="text-[16px] font-extrabold text-ink">
            No {noun(2)} fit {activeHere.length > 1 ? 'these filters' : 'this filter'}.
          </p>
          {remove ? (
            <FinderButton tone={tone} arrow={false} onClick={() => setFilters((f) => withoutFilter(f, remove.key))}>
              Remove the {FILTER_NAMES[remove.key]} filter ({remove.count} {noun(remove.count)})
            </FinderButton>
          ) : (
            <FinderButton tone={tone} arrow={false} onClick={() => setFilters(NO_FILTERS)}>
              Clear filters ({total} {noun(total)})
            </FinderButton>
          )}
        </div>
      ) : (
        <section
          aria-label={isGroup ? 'Group classes' : '1:1 tutors'}
          className="grid gap-x-ds-4 gap-y-ds-5 pt-ds-2 [grid-template-columns:repeat(auto-fill,minmax(min(320px,100%),1fr))]"
        >
          {isGroup
            ? classes.map((c) => (
                <FinderMatchCard key={c.id} tone={tone} card={c.card} href={classHref(c.id, p.role, false)} />
              ))
            : tutors.map((t) => <TutorCard key={t.id} tutor={t} href={tutorHref(t.id)} />)}
        </section>
      )}

      <p className="text-[14px] text-ink-muted">
        Looking for something else?{' '}
        <Link href="/find" className="font-extrabold text-ink underline underline-offset-2">
          Start a new search
        </Link>
      </p>

      <Sheet
        open={sheet === 'availability'}
        onClose={closeSheet}
        title="Availability"
        footer={
          <FinderButton tone={tone} arrow={false} onClick={closeSheet}>
            Show {shown} {noun(shown)}
          </FinderButton>
        }
      >
        <p className="text-[14px] text-ink-muted">Pick any that work. None picked means any time.</p>
        {AVAILABILITY_BLOCKS.map((b) => {
          const on = filters.blocks.includes(b.value);
          return (
            <OptionCard
              key={b.value}
              tone={tone}
              multi
              label={b.label}
              selected={on}
              onSelect={() =>
                setFilters((f) => ({
                  ...f,
                  blocks: on ? f.blocks.filter((x) => x !== b.value) : [...f.blocks, b.value],
                }))
              }
            />
          );
        })}
      </Sheet>

      <Sheet open={sheet === 'budget'} onClose={closeSheet} title="Budget (TTD a month)">
        {BUDGET_BANDS.map((b) => (
          <OptionCard
            key={b.value}
            tone={tone}
            label={budgetShort(b.value)}
            selected={filters.budget === b.value}
            onSelect={() => chooseBudget(b.value)}
          />
        ))}
      </Sheet>

      <Sheet open={sheet === 'delivery'} onClose={closeSheet} title="Online or in person">
        {DELIVERY_PREFS.map((d) => (
          <OptionCard
            key={d.value}
            tone={tone}
            label={d.value === 'either' ? 'Either' : d.label}
            selected={filters.delivery === d.value}
            onSelect={() => chooseDelivery(d.value)}
          />
        ))}
      </Sheet>

      <Sheet open={sheet === 'level'} onClose={closeSheet} title="What level?">
        {QUESTIONNAIRE_LEVELS.map((l) => (
          <OptionCard
            key={l.value}
            tone={tone}
            label={FINDER_LEVEL_LABELS[l.value]}
            selected={p.level === l.value}
            onSelect={() => chooseLevel(l.value)}
          />
        ))}
      </Sheet>
    </div>
  );
}

/** A filter: its name until it is set, then the value it is set to. */
function FilterButton({ name, value, onClick }: { name: string; value: string | null; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      aria-label={value ? `${name}: ${value}` : name}
      className={cn(
        'inline-flex min-h-[44px] items-center gap-[6px] rounded-ds-full px-[14px] text-[14px] font-extrabold',
        value ? 'bw-bold border-ink bg-ink text-on-ink' : 'bw-hair border-ink bg-surface-card text-ink',
        FOCUS
      )}
    >
      {value ?? name}
      <ChevronDown aria-hidden className="size-4" strokeWidth={2.5} />
    </button>
  );
}

/** Nothing at all on this side of the switch for the level and subjects. */
function Nothing({
  isGroup,
  other,
  onSwitch,
  children,
}: {
  isGroup: boolean;
  other: number;
  onSwitch: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-ds-3">
      {children ?? (
        <p className="text-[16px] font-extrabold text-ink">
          {isGroup ? 'No group classes for this yet.' : 'No 1:1 tutors for this yet.'}
        </p>
      )}
      {other > 0 ? (
        <FinderLink onClick={onSwitch} className="self-start">
          {isGroup
            ? `See ${other} 1:1 ${other === 1 ? 'tutor' : 'tutors'}`
            : `See ${other} group ${other === 1 ? 'class' : 'classes'}`}
        </FinderLink>
      ) : null}
    </div>
  );
}

function TutorCard({ tutor, href }: { tutor: ResultTutor; href: string }) {
  const times = tutor.blocks.map((b) => BLOCK_LABEL.get(b) ?? b);
  return (
    <Link
      href={href}
      className={cn(
        'flex flex-col gap-ds-3 rounded-[10px] bw-bold border-ink bg-surface-card p-[14px] text-left',
        'shadow-[0_4px_0_rgb(var(--ds-ink))] transition-[transform,box-shadow] duration-[90ms] active:translate-y-[2px]',
        FOCUS
      )}
    >
      <div className="flex items-start gap-ds-3">
        {tutor.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={tutor.avatarUrl} alt="" className="size-14 shrink-0 rounded-full bw-bold border-ink object-cover" />
        ) : (
          <span className="grid size-14 shrink-0 place-items-center rounded-full bw-bold border-ink bg-surface-sunken font-display text-[20px] font-extrabold text-ink">
            {tutor.name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-[18px] font-extrabold leading-[1.15] text-ink [overflow-wrap:anywhere]">
            {tutor.name}
          </h3>
          <p className="mt-[2px] text-[13px] text-ink-muted [overflow-wrap:anywhere]">{tutor.subjects.join(', ')}</p>
          {tutor.verified ? (
            <span className="mt-ds-1 inline-flex items-center gap-[4px] rounded-ds-full bw-hair border-brand-edge bg-[#e6f7ec] px-2 py-[2px] text-[12px] font-extrabold text-ink">
              <ShieldCheck aria-hidden className="size-[14px] text-brand-edge" strokeWidth={2.5} />
              iTutor Verified
            </span>
          ) : null}
        </div>
      </div>
      <div className="flex items-end justify-between gap-ds-3 bw-t-hair border-line-soft pt-ds-2">
        <p className="min-w-0 text-[13px] font-extrabold leading-[1.3] text-ink">
          {times.length === 0 ? '1:1 lessons' : times.slice(0, 2).join(' · ') + (times.length > 2 ? ` +${times.length - 2}` : '')}
        </p>
        <p className="shrink-0 whitespace-nowrap font-display text-[19px] font-extrabold text-ink">
          TT${tutor.priceFrom}
          <span className="text-[13px] font-extrabold">/hr</span>
        </p>
      </div>
    </Link>
  );
}
